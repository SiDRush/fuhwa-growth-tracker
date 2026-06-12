// Vercel Serverless Function proxy to bypass Fuhwa API CORS restrictions on production
export default async function handler(req, res) {
    // Enable CORS for frontend requests
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    const { fundID, sDate, eDate } = req.query;

    if (!fundID || !sDate || !eDate) {
        res.status(400).json({ status: -1, message: 'Missing parameters: fundID, sDate, and eDate are required.' });
        return;
    }

    // Build the Fuhwa Trust API endpoint URL
    const targetUrl = `https://www.fhtrust.com.tw/api/fundNav?fundID=${fundID}&sDate=${encodeURIComponent(sDate)}&eDate=${encodeURIComponent(eDate)}`;

    try {
        const apiResponse = await fetch(targetUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }
        });

        if (!apiResponse.ok) {
            res.status(apiResponse.status).json({ 
                status: -2, 
                message: `Fuhwa API returned error status ${apiResponse.status}` 
            });
            return;
        }

        const data = await apiResponse.json();
        res.status(200).json(data);
    } catch (error) {
        res.status(500).json({ 
            status: -3, 
            message: `Proxy error fetching Fuhwa API: ${error.message}` 
        });
    }
}
