/**
 * 重新导入手机号数据
 * 1. 删除旧的 paypal_phones 和 pool_phones 数据
 * 2. 导入新的手机号数据（只保留手机号和 API 地址，去掉 key）
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_app',
    password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: process.env.DB_NAME || 'plus_papay',
};

// 新的手机号数据（格式：手机号----API地址）
const NEW_PAYPAL_PHONES = `+15722231706----https://sms.699.chat/api/get_sms?key=dd71fdf560594637b7ce16b66016a178
+19439430115----http://a.62-us.com/api/get_sms?key=f94b7c80510dc6a462eb22f2a1a840ca
+19436780763----http://a.62-us.com/api/get_sms?key=7b222d52f9360a896993f36db2794d5f
+19436661455----http://a.62-us.com/api/get_sms?key=67990bba805a11e9d6b9596f4b06a518
+19432401257----http://a.62-us.com/api/get_sms?key=6d9ad13dab5e2b23b84d864bcffd0915
+19432236654----http://a.62-us.com/api/get_sms?key=e7b5df8a9a82397854d0517a952600e8
+19432433582----http://a.62-us.com/api/get_sms?key=121a254c3c128dfb0b17ba9197884942
+19432298811----http://a.62-us.com/api/get_sms?key=9a53a4e4235918d7982e1c6b29ab4191
+19439435681----http://a.62-us.com/api/get_sms?key=180318fc61ecf4aca89b90ae91b0bce1
+19437775753----http://a.62-us.com/api/get_sms?key=eb808bbb9af720c7124823441eb9d970
+19437701276----http://a.62-us.com/api/get_sms?key=5c76b973f290bf943d18d9fb808f6ce0
+19432580034----http://a.62-us.com/api/get_sms?key=475bda38f464515d66324b0e7d99c4e2
+19432344702----http://a.62-us.com/api/get_sms?key=351d391ea532ab10da35861dba3c98e6
+19432390145----http://a.62-us.com/api/get_sms?key=d9197fcb289fb2e1aa4f46f21904eb1d
+19432640723----http://a.62-us.com/api/get_sms?key=ac3573b77261ce107bc8361637e7c91a
+19432295017----http://a.62-us.com/api/get_sms?key=e8b54d9751984191543e8cb0beef6279
+19432227063----http://a.62-us.com/api/get_sms?key=1f99a095ddd0c4f6cc8a40187c0444fe
+19437775861----http://a.62-us.com/api/get_sms?key=baf16d9208262fa8717b24e72ecddb41
+19434704094----http://a.62-us.com/api/get_sms?key=78404fd47e1466c51d83e94678fcbb4a
+19434696907----http://a.62-us.com/api/get_sms?key=c30f8be97d09c96f41b36b1ab36f4a5e
+19432079235----http://a.62-us.com/api/get_sms?key=fc285dc9b8cbabd5ffcd31dd6991e941`;

const NEW_AUTH_PHONE_ASSETS = `+16292612235----https://mail-api.yuecheng.shop/adminapi/jsscript/smsInfo/ABC_sms?key=eca_tr_KBALYbNvISZACB1BDUL3y4JX
+13026878748----https://mail-api.yuecheng.shop/adminapi/jsscript/smsInfo/ABC_sms?key=eca_tr_PEaiASYiDmO3CF9KOvgC6NrV
+13022413075----https://mail-api.yuecheng.shop/adminapi/jsscript/smsInfo/ABC_sms?key=eca_tr_GIA9L9kO76MTfCKxDQaHxOsF
+13183502755----https://mail-api.yuecheng.shop/adminapi/jsscript/smsInfo/ABC_sms?key=eca_tr_AN2RN6QBmDnAPBGXF4hNFmCi
+14102400415----https://mail-api.yuecheng.shop/adminapi/jsscript/smsInfo/ABC_sms?key=eca_tr_lmL8n6g95g0uUc4H9i500OGr`;

/**
 * 解析手机号数据
 */
function parsePhoneData(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
    const phones = [];
    
    for (const line of lines) {
        const parts = line.split('----');
        if (parts.length >= 2) {
            const phone = parts[0].trim();
            const apiUrl = parts[1].trim();
            
            if (/^\+?\d{6,15}$/.test(phone)) {
                phones.push({
                    phone,
                    apiUrl  // 直接保存完整 URL
                });
            }
        }
    }
    
    return phones;
}

async function main() {
    console.log('='.repeat(60));
    console.log('重新导入手机号数据');
    console.log('='.repeat(60));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 解析新数据
        const paypalPhones = parsePhoneData(NEW_PAYPAL_PHONES);
        const authPhones = parsePhoneData(NEW_AUTH_PHONE_ASSETS);
        
        console.log(`解析到 paypal_phones: ${paypalPhones.length} 条`);
        console.log(`解析到 auth_phone_assets: ${authPhones.length} 条`);
        console.log();

        // 显示解析结果示例
        console.log('【解析示例 - paypal_phones】');
        for (let i = 0; i < Math.min(3, paypalPhones.length); i++) {
            const p = paypalPhones[i];
            console.log(`  ${p.phone}`);
            console.log(`    原始: ${p.apiUrl}`);
            console.log(`    提取: ${p.baseUrl}`);
        }
        console.log();

        console.log('【解析示例 - auth_phone_assets】');
        for (let i = 0; i < Math.min(3, authPhones.length); i++) {
            const p = authPhones[i];
            console.log(`  ${p.phone}`);
            console.log(`    原始: ${p.apiUrl}`);
            console.log(`    提取: ${p.baseUrl}`);
        }
        console.log();

        // 2. 删除旧数据
        console.log('【2. 删除旧数据】');
        console.log('-'.repeat(40));
        
        // 检查表是否存在
        const [tables] = await connection.query(`
            SELECT TABLE_NAME 
            FROM information_schema.TABLES 
            WHERE TABLE_SCHEMA = ? 
            AND TABLE_NAME IN ('paypal_phones', 'pool_phones', 'auth_phone_assets')
        `, [DB_CONFIG.database]);
        
        const tableNames = tables.map(t => t.TABLE_NAME);
        
        if (tableNames.includes('paypal_phones')) {
            const [result] = await connection.query('DELETE FROM paypal_phones');
            console.log(`  删除 paypal_phones: ${result.affectedRows} 条`);
        }
        
        if (tableNames.includes('pool_phones')) {
            const [result] = await connection.query('DELETE FROM pool_phones');
            console.log(`  删除 pool_phones: ${result.affectedRows} 条`);
        }
        
        if (tableNames.includes('auth_phone_assets')) {
            const [result] = await connection.query('DELETE FROM auth_phone_assets');
            console.log(`  删除 auth_phone_assets: ${result.affectedRows} 条`);
        }
        console.log();

        // 3. 导入新的 paypal_phones 数据（保存完整 URL）
        console.log('【3. 导入 paypal_phones 数据】');
        console.log('-'.repeat(40));
        
        if (paypalPhones.length > 0) {
            for (const p of paypalPhones) {
                await connection.query(`
                    INSERT INTO paypal_phones (phone, sms_api_key, api_url, country, status)
                    VALUES (?, ?, ?, 'us', '正常')
                `, [p.phone, '', p.apiUrl]);
            }
            console.log(`  已导入 ${paypalPhones.length} 条`);
        }
        console.log();

        // 4. 导入新的 auth_phone_assets 数据（保存完整 URL）
        console.log('【4. 导入 auth_phone_assets 数据】');
        console.log('-'.repeat(40));
        
        if (authPhones.length > 0) {
            for (const p of authPhones) {
                await connection.query(`
                    INSERT INTO auth_phone_assets (phone, api_url, status)
                    VALUES (?, ?, '可用')
                `, [p.phone, p.apiUrl]);
            }
            console.log(`  已导入 ${authPhones.length} 条`);
        }
        console.log();

        // 5. 验证结果
        console.log('【5. 验证导入结果】');
        console.log('-'.repeat(40));
        
        const [paypalCount] = await connection.query('SELECT COUNT(*) as count FROM paypal_phones');
        const [authCount] = await connection.query('SELECT COUNT(*) as count FROM auth_phone_assets');
        
        console.log(`  paypal_phones: ${paypalCount[0].count} 条`);
        console.log(`  auth_phone_assets: ${authCount[0].count} 条`);
        console.log();

        // 显示导入的数据
        console.log('【paypal_phones 数据预览】');
        const [paypalData] = await connection.query(
            'SELECT phone, api_url FROM paypal_phones LIMIT 5'
        );
        for (const p of paypalData) {
            console.log(`  ${p.phone} -> ${p.api_url}`);
        }
        console.log();

        console.log('【auth_phone_assets 数据预览】');
        const [authData] = await connection.query(
            'SELECT phone, api_url FROM auth_phone_assets LIMIT 5'
        );
        for (const p of authData) {
            console.log(`  ${p.phone} -> ${p.api_url}`);
        }
        console.log();

        console.log('='.repeat(60));
        console.log('导入完成！');
        console.log('='.repeat(60));

    } finally {
        await connection.end();
    }
}

main().catch(console.error);
