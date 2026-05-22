/**
 * 测试修改后的手机号获取功能
 */

require('dotenv').config();
const db = require('./database-module');

async function test() {
    console.log('='.repeat(60));
    console.log('测试修改后的手机号获取功能');
    console.log('='.repeat(60));
    console.log();

    try {
        // 1. 测试获取可用 PayPal 手机号
        console.log('【1. 测试获取可用 PayPal 手机号】');
        console.log('-'.repeat(40));
        
        const phone = await db.getAvailablePayPalPhone();
        if (phone) {
            console.log(`  ✅ 获取成功!`);
            console.log(`     手机号: ${phone.phone}`);
            console.log(`     前缀: ${phone.phone_prefix}`);
            console.log(`     API Key: ${phone.api_key || '无'}`);
            console.log(`     API URL: ${phone.api_url}`);
            console.log(`     国家: ${phone.country}`);
            
            // 测试锁定
            console.log();
            console.log('  测试锁定...');
            await db.lockPayPalPhone(phone.phone, 'test-worker');
            console.log(`  ✅ 锁定成功`);
            
            await db.releasePayPalPhone(phone.phone);
            console.log(`  ✅ 释放成功`);
        } else {
            console.log(`  ❌ 没有可用的 PayPal 手机号`);
        }
        console.log();

        // 2. 获取多个手机号测试
        console.log('【2. 测试获取多个手机号（验证 key 提取）】');
        console.log('-'.repeat(40));
        
        for (let i = 0; i < 5; i++) {
            const p = await db.getAvailablePayPalPhone();
            if (p) {
                console.log(`  [${i+1}] ${p.phone}`);
                console.log(`      API Key: ${p.api_key ? p.api_key.substring(0, 15) + '...' : '(无)'}`);
                console.log(`      URL: ${p.api_url.substring(0, 50)}...`);
            }
        }
        console.log();

        console.log('='.repeat(60));
        console.log('测试完成');
        console.log('='.repeat(60));

    } catch (error) {
        console.error('测试失败:', error);
    } finally {
        await db.close();
    }
}

test().catch(console.error);
