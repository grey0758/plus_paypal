/**
 * 测试获取手机号和邮箱功能
 */

require('dotenv').config();
const db = require('./database-module');

async function testPhoneAndEmail() {
    console.log('='.repeat(60));
    console.log('手机号和邮箱获取测试');
    console.log('='.repeat(60));
    console.log();

    try {
        // 1. 测试获取可用邮箱
        console.log('【1. 测试获取可用邮箱】');
        console.log('-'.repeat(40));
        try {
            const email = await db.getAvailableEmail();
            if (email) {
                console.log(`  ✅ 获取成功!`);
                console.log(`     邮箱: ${email.email}`);
                console.log(`     密码: ${email.password ? '有' : '无'}`);
                console.log(`     ClientID: ${email.client_id ? '有' : '无'}`);
                console.log(`     RefreshToken: ${email.refresh_token ? '有' : '无'}`);
            } else {
                console.log(`  ❌ 没有可用的未注册邮箱`);
            }
        } catch (e) {
            console.log(`  ❌ 获取失败: ${e.message}`);
        }
        console.log();

        // 2. 测试获取可用 PayPal 手机号
        console.log('【2. 测试获取可用 PayPal 手机号】');
        console.log('-'.repeat(40));
        try {
            const phone = await db.getAvailablePayPalPhone();
            if (phone) {
                console.log(`  ✅ 获取成功!`);
                console.log(`     手机号: ${phone.phone}`);
                console.log(`     前缀: ${phone.phone_prefix}`);
                console.log(`     SMS API Key: ${phone.api_key || '无'}`);
                console.log(`     API URL: ${phone.api_url || '无'}`);
                console.log(`     国家: ${phone.country}`);
            } else {
                console.log(`  ❌ 没有可用的 PayPal 手机号`);
            }
        } catch (e) {
            console.log(`  ❌ 获取失败: ${e.message}`);
        }
        console.log();

        // 3. 测试获取可用 OAuth 手机号
        console.log('【3. 测试获取可用 OAuth 手机号】');
        console.log('-'.repeat(40));
        try {
            const phone = await db.getAvailableOAuthPhone();
            if (phone) {
                console.log(`  ✅ 获取成功!`);
                console.log(`     手机号: ${phone.phone}`);
                console.log(`     前缀: ${phone.phone_prefix}`);
                console.log(`     API Key: ${phone.api_key || '无'}`);
                console.log(`     API URL: ${phone.api_url || '无'}`);
                console.log(`     国家: ${phone.country}`);
            } else {
                console.log(`  ❌ 没有可用的 OAuth 手机号`);
            }
        } catch (e) {
            console.log(`  ❌ 获取失败: ${e.message}`);
        }
        console.log();

        // 4. 测试获取可用代理
        console.log('【4. 测试获取可用代理】');
        console.log('-'.repeat(40));
        try {
            const proxy = await db.getAvailableProxy();
            if (proxy) {
                console.log(`  ✅ 获取成功!`);
                console.log(`     IP: ${proxy.ip || proxy.host || 'N/A'}`);
                console.log(`     端口: ${proxy.port || 'N/A'}`);
                console.log(`     国家: ${proxy.country || 'N/A'}`);
            } else {
                console.log(`  ⚠️ 没有可用代理（这在测试环境可能是正常的）`);
            }
        } catch (e) {
            console.log(`  ⚠️ 获取代理失败: ${e.message}`);
        }
        console.log();

        // 5. 测试 wyx66 邮箱 API（如果配置了）
        console.log('【5. 测试 wyx66 邮箱 API】');
        console.log('-'.repeat(40));
        if (process.env.IMAP_API_BASE && process.env.POOL_EMAIL_CLIENT_ID) {
            console.log(`  配置信息:`);
            console.log(`     IMAP API Base: ${process.env.IMAP_API_BASE}`);
            console.log(`     Client ID: ${process.env.POOL_EMAIL_CLIENT_ID.substring(0, 10)}...`);
            console.log(`  ✅ API 已配置`);
        } else {
            console.log(`  ⚠️ API 未配置`);
        }
        console.log();

        // 6. 测试锁手机号
        console.log('【6. 测试锁定手机号】');
        console.log('-'.repeat(40));
        try {
            const phone = await db.getAvailablePayPalPhone();
            if (phone) {
                const lockResult = await db.lockPayPalPhone(phone.phone, 'test-worker');
                console.log(`  ✅ 锁定成功: ${phone.phone}`);
                
                // 释放手机号
                const releaseResult = await db.releasePayPalPhone(phone.phone);
                console.log(`  ✅ 释放成功: ${phone.phone}`);
            } else {
                console.log(`  ⚠️ 没有可用的手机号来测试锁定`);
            }
        } catch (e) {
            console.log(`  ❌ 测试失败: ${e.message}`);
        }
        console.log();

        console.log('='.repeat(60));
        console.log('测试完成');
        console.log('='.repeat(60));

    } catch (error) {
        console.error('测试过程出错:', error);
    } finally {
        await db.close();
    }
}

testPhoneAndEmail().catch(console.error);
