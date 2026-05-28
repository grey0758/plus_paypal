const axios = require('axios');

async function checkBitBrowser() {
    const API_URL = 'http://127.0.0.1:54345';
    try {
        const res = await axios.post(`${API_URL}/browser/list`, { page: 0, pageSize: 200 }, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 10000
        });
        const list = res?.data?.data?.list || [];
        console.log(`BitBrowser: Connected`);
        console.log(`Windows: ${list.length}`);
        list.forEach(w => {
            console.log(`  ${w.id} | ${w.name || '(no name)'} | status=${w.status === 1 ? 'running' : 'closed'} | proxy=${w.host && w.port ? w.host + ':' + w.port : 'none'}`);
        });
    } catch (e) {
        console.log(`BitBrowser: Connection failed - ${e.message}`);
    }
}

checkBitBrowser();
