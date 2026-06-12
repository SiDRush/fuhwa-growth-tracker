// Application Logic for Fuhwa Fund NAV Tracker

document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const queryForm = document.getElementById('queryForm');
    const fundIDSelect = document.getElementById('fundID');
    const customFundIDInput = document.getElementById('customFundID');
    const startDateInput = document.getElementById('startDate');
    const endDateInput = document.getElementById('endDate');
    const btnQuery = document.getElementById('btnQuery');
    const apiStatusBadge = document.getElementById('apiStatusBadge');
    
    // Info elements
    const infoFundName = document.getElementById('infoFundName');
    const infoFundID = document.getElementById('infoFundID');
    const infoDataCount = document.getElementById('infoDataCount');
    const infoMaxNAV = document.getElementById('infoMaxNAV');
    const infoMinNAV = document.getElementById('infoMinNAV');
    
    // Overlay elements
    const chartLoader = document.getElementById('chartLoader');
    const chartError = document.getElementById('chartError');
    const chartErrorMsg = document.getElementById('chartErrorMsg');
    const chartSubTitle = document.getElementById('chartSubTitle');
    
    // Table body
    const navTableBody = document.getElementById('navTableBody');
    
    // Toast elements
    const toast = document.getElementById('toast');
    const toastMessage = document.getElementById('toastMessage');
    
    // Chart.js instance
    let trendChart = null;

    // Presets mapper for cleaner display in case API names are garbled
    const fundNamesMap = {
        'ETF23': '復華台灣50主動式ETF',
        'ETF22': '復華日經225主動式ETF',
        'ETF21': '復華日本半導體主動式ETF',
        '00929': '復華台灣科技優息ETF'
    };

    // Toggle custom Fund ID input
    fundIDSelect.addEventListener('change', () => {
        if (fundIDSelect.value === 'custom') {
            customFundIDInput.style.display = 'block';
            customFundIDInput.required = true;
            customFundIDInput.focus();
        } else {
            customFundIDInput.style.display = 'none';
            customFundIDInput.required = false;
        }
    });

    // Form submission handler
    queryForm.addEventListener('submit', (e) => {
        e.preventDefault();
        fetchFundData();
    });

    // Main fetch function
    async function fetchFundData() {
        // Get parameters
        let id = fundIDSelect.value;
        if (id === 'custom') {
            id = customFundIDInput.value.trim().toUpperCase();
            if (!id) {
                showToast('請輸入自訂代號', 'error');
                return;
            }
        }

        const startRaw = startDateInput.value;
        const endRaw = endDateInput.value;

        if (new Date(startRaw) > new Date(endRaw)) {
            showToast('開始日期不得晚於結束日期', 'error');
            return;
        }

        // Format dates: YYYY-MM-DD -> YYYY/MM/DD
        const sDate = startRaw.replace(/-/g, '/');
        const eDate = endRaw.replace(/-/g, '/');

        // Show loading states
        setLoading(true);

        // Determine whether to fetch from local Vercel proxy or direct Fuhwa API
        // If hosted on a production website (like vercel.app), query Vercel Serverless proxy to bypass CORS
        let apiUrl = '';
        const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        const isFileProtocol = window.location.protocol === 'file:';
        
        if (isLocalhost || isFileProtocol) {
            // Direct API query (Fuhwa API supports CORS from localhost; file:// will fail CORS and trigger mock data)
            apiUrl = `https://www.fhtrust.com.tw/api/fundNav?fundID=${id}&sDate=${encodeURIComponent(sDate)}&eDate=${encodeURIComponent(eDate)}`;
        } else {
            // Vercel Serverless Function Proxy
            apiUrl = `/api/fundNav?fundID=${id}&sDate=${encodeURIComponent(sDate)}&eDate=${encodeURIComponent(eDate)}`;
        }

        try {
            const response = await fetch(apiUrl);

            if (!response.ok) {
                throw new Error(`HTTP error! Status: ${response.status}`);
            }

            const data = await response.json();
            
            if (data.status !== 0 || !data.result || data.result.length === 0) {
                throw new Error('API 回傳無資料。可能該代號在所選區間沒有資料，或是無此代號。');
            }

            // Check if returned data contains placeholder "X" values (e.g. invalid fund IDs on this endpoint)
            const firstItem = data.result[0];
            if (firstItem.pnav === 'X' || firstItem.pnav === null) {
                throw new Error(`代號 "${id}" 無法透過此 API 獲取有效數據。該 API 主要支援主動式 ETF (如 ETF23, ETF22, ETF21)。`);
            }

            // Update UI with fetched data
            processAndRenderData(id, data.result, sDate, eDate);
            showToast('資料載入成功！', 'success');
            updateApiStatus(true, 'API 連線正常');

        } catch (error) {
            console.error('API Fetch Error:', error);
            
            // If fetching fails (e.g. CORS on flat file:// origin, offline, or invalid fund ID), 
            // check if we can fall back to mock data to maintain premium experience, or show error.
            if (id === 'ETF23' || id === 'ETF22' || id === 'ETF21') {
                showToast(`串接失敗，啟用備用模擬數據展示 (${error.message})`, 'error');
                generateMockData(id, startRaw, endRaw);
                updateApiStatus(false, '啟用備用模擬數據');
            } else {
                showToast(error.message || '連線失敗，請檢查網路或 API 格式', 'error');
                showErrorState(error.message || '無法取得該基金資料，請確認代號是否正確。');
                updateApiStatus(false, 'API 連線失敗');
            }
        } finally {
            setLoading(false);
        }
    }

    // Process and display data
    function processAndRenderData(id, rawList, sDate, eDate) {
        // Sort by date ascending (API might return descending or ascending, sort to make sure chart is correct)
        const sortedList = [...rawList].sort((a, b) => new Date(a.navDate) - new Date(b.navDate));

        const labels = [];
        const navValues = [];
        const changeRates = [];
        
        let maxNav = -Infinity;
        let minNav = Infinity;
        let fundName = sortedList[0].twNameFull || fundNamesMap[id] || id;

        // Clean up name if it has garbled marks
        if (fundName.includes('') || fundName.includes('?')) {
            fundName = fundNamesMap[id] || id;
        }

        // Build tables and chart datasets
        navTableBody.innerHTML = '';
        
        sortedList.forEach((item, index) => {
            const dateStr = item.navDate;
            const pnav = parseFloat(item.pnav);
            const change = parseFloat(item.change) || 0;
            
            // Calculate change range % if missing or string
            let changeRangeStr = item.changeRange || '0.00%';
            let changeRangeVal = parseFloat(changeRangeStr.replace('%', '')) || 0;
            
            // Acc return % (compared to the first day in this selected range)
            const firstNav = parseFloat(sortedList[0].pnav);
            const cumReturn = ((pnav - firstNav) / firstNav * 100);

            labels.push(dateStr);
            navValues.push(pnav);
            changeRates.push(changeRangeVal);

            if (pnav > maxNav) maxNav = pnav;
            if (pnav < minNav) minNav = pnav;

            // Append row to table
            const tr = document.createElement('tr');
            
            const tdDate = document.createElement('td');
            tdDate.textContent = dateStr;
            tr.appendChild(tdDate);

            const tdNav = document.createElement('td');
            tdNav.textContent = pnav.toFixed(2);
            tdNav.style.fontWeight = '700';
            tr.appendChild(tdNav);

            const tdChange = document.createElement('td');
            tdChange.textContent = (change >= 0 ? '+' : '') + change.toFixed(2);
            tdChange.className = change > 0 ? 'positive' : (change < 0 ? 'negative' : '');
            tr.appendChild(tdChange);

            const tdChangeRange = document.createElement('td');
            tdChangeRange.textContent = (changeRangeVal >= 0 ? '+' : '') + changeRangeVal.toFixed(2) + '%';
            tdChangeRange.className = changeRangeVal > 0 ? 'positive' : (changeRangeVal < 0 ? 'negative' : '');
            tr.appendChild(tdChangeRange);

            const tdCumReturn = document.createElement('td');
            tdCumReturn.textContent = (cumReturn >= 0 ? '+' : '') + cumReturn.toFixed(2) + '%';
            tdCumReturn.className = cumReturn > 0 ? 'positive' : (cumReturn < 0 ? 'negative' : '');
            tr.appendChild(tdCumReturn);

            navTableBody.appendChild(tr);
        });

        // Update Info Panel
        infoFundName.textContent = fundName;
        infoFundID.textContent = id;
        infoDataCount.textContent = `${sortedList.length} 筆`;
        infoMaxNAV.textContent = `${maxNav.toFixed(2)} 元`;
        infoMinNAV.textContent = `${minNav.toFixed(2)} 元`;

        // Update Chart Subtitle
        chartSubTitle.textContent = `顯示 ${fundName} (${id}) 在 ${sDate} ~ ${eDate} 的變化趨勢`;

        // Draw Chart
        drawChart(labels, navValues, fundName);
    }

    // Generate Mock Data for offline/local file demo
    function generateMockData(id, startStr, endStr) {
        const start = new Date(startStr);
        const end = new Date(endStr);
        const list = [];
        
        let currentNav = id === 'ETF23' ? 19.20 : (id === 'ETF22' ? 24.50 : 15.80);
        let baseDate = new Date(start);

        // Predefined name
        const fundName = fundNamesMap[id] || `復華基金 ${id}`;

        // Populate days
        while (baseDate <= end) {
            // Exclude weekends (mutual funds don't update NAV on weekends)
            const day = baseDate.getDay();
            if (day !== 0 && day !== 6) {
                const dateFormatted = `${baseDate.getFullYear()}/${String(baseDate.getMonth() + 1).padStart(2, '0')}/${String(baseDate.getDate()).padStart(2, '0')}`;
                
                // Add minor random fluctuation (-2.5% to +2.5%)
                const changePct = (Math.random() * 5 - 2.5) / 100;
                const change = currentNav * changePct;
                const prevNav = currentNav;
                currentNav = currentNav + change;
                
                list.push({
                    fundID: id,
                    twNameFull: fundName,
                    pnav: currentNav.toFixed(2),
                    navDate: dateFormatted,
                    change: change.toFixed(2),
                    changeRange: `${(changePct * 100).toFixed(2)}%`
                });
            }
            // Move to next day
            baseDate.setDate(baseDate.getDate() + 1);
        }

        if (list.length === 0) {
            showToast('所選區間皆為假日，無法生成模擬數據', 'error');
            showErrorState('所選區間均為非交易日(週末)，請調整日期。');
            return;
        }

        processAndRenderData(id, list, startStr.replace(/-/g, '/'), endStr.replace(/-/g, '/'));
    }

    // Render ChartJS
    function drawChart(labels, dataPoints, labelName) {
        const ctx = document.getElementById('trendChart').getContext('2d');
        
        // Destroy existing chart to prevent overlays
        if (trendChart) {
            trendChart.destroy();
        }

        // Create Gradient Fill
        const gradient = ctx.createLinearGradient(0, 0, 0, 300);
        gradient.addColorStop(0, 'rgba(6, 182, 212, 0.35)');
        gradient.addColorStop(1, 'rgba(6, 182, 212, 0)');

        trendChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [{
                    label: '淨值 (TWD)',
                    data: dataPoints,
                    borderColor: '#06b6d4',
                    borderWidth: 3,
                    backgroundColor: gradient,
                    fill: true,
                    tension: 0.3, // curved line
                    pointBackgroundColor: '#06b6d4',
                    pointBorderColor: '#070913',
                    pointBorderWidth: 2,
                    pointRadius: 4,
                    pointHoverRadius: 6,
                    pointHoverBorderWidth: 3,
                    pointHoverBackgroundColor: '#ffffff',
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false // hide legend since we only have 1 dataset
                    },
                    tooltip: {
                        backgroundColor: '#0f142a',
                        titleColor: '#94a3b8',
                        titleFont: { family: 'Outfit' },
                        bodyColor: '#f8fafc',
                        bodyFont: { family: 'Outfit', weight: 'bold' },
                        borderColor: 'rgba(255, 255, 255, 0.08)',
                        borderWidth: 1,
                        padding: 12,
                        displayColors: false,
                        callbacks: {
                            label: function(context) {
                                return `淨值: NT$ ${context.parsed.y.toFixed(2)}`;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        grid: {
                            color: 'rgba(255, 255, 255, 0.03)',
                            drawBorder: false
                        },
                        ticks: {
                            color: '#94a3b8',
                            font: { family: 'Outfit', size: 11 }
                        }
                    },
                    y: {
                        grid: {
                            color: 'rgba(255, 255, 255, 0.04)',
                            drawBorder: false
                        },
                        ticks: {
                            color: '#94a3b8',
                            font: { family: 'Outfit', size: 11 },
                            callback: function(value) {
                                return '$' + value.toFixed(2);
                            }
                        }
                    }
                }
            }
        });
    }

    // Loading indicator toggle
    function setLoading(isLoading) {
        if (isLoading) {
            btnQuery.disabled = true;
            btnQuery.querySelector('.btn-text').classList.add('hidden');
            btnQuery.querySelector('.spinner').classList.remove('hidden');
            chartLoader.classList.remove('hidden');
            chartError.classList.add('hidden');
        } else {
            btnQuery.disabled = false;
            btnQuery.querySelector('.btn-text').classList.remove('hidden');
            btnQuery.querySelector('.spinner').classList.add('hidden');
            chartLoader.classList.add('hidden');
        }
    }

    // Show error overlays
    function showErrorState(message) {
        chartError.classList.remove('hidden');
        chartErrorMsg.textContent = message;
        navTableBody.innerHTML = `
            <tr class="empty-row">
                <td colspan="5" class="negative">載入失敗: ${message}</td>
            </tr>
        `;
        // Clear summary info
        infoFundName.textContent = '--';
        infoFundID.textContent = '--';
        infoDataCount.textContent = '--';
        infoMaxNAV.textContent = '--';
        infoMinNAV.textContent = '--';
        
        if (trendChart) {
            trendChart.destroy();
            trendChart = null;
        }
    }

    // Status Badge Updater
    function updateApiStatus(isOnline, text) {
        const dot = apiStatusBadge.querySelector('.status-dot');
        const label = apiStatusBadge.querySelector('.status-text');
        
        label.textContent = text;
        if (isOnline) {
            dot.className = 'status-dot online';
        } else {
            dot.className = 'status-dot offline';
            dot.style.backgroundColor = '#ef4444';
            dot.style.boxShadow = '0 0 8px #ef4444';
        }
    }

    // Toast Notifications
    function showToast(message, type = 'info') {
        toastMessage.textContent = message;
        toast.className = `toast show ${type}`;
        
        setTimeout(() => {
            toast.classList.remove('show');
        }, 3500);
    }

    // Quick Action: Pre-populate dates to cover user request range
    // User requested sDate=2026%2F06%2F05&eDate=2026%2F06%2F12
    startDateInput.value = '2026-06-05';
    endDateInput.value = '2026-06-12';

    // Auto run query on load to show beautiful chart instantly
    fetchFundData();
});
