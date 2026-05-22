/**
 * 测试登录流程
 */

require('dotenv').config();
const db = require('./db');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const { extractSessionFromPage, fetchSessionFromApi } = require('./gpt-login');

async function testLogin() {
    console.log('[Test] 开始测试登录流程...\n');
    
    // 1. 测试浏览器打开
    console.log('[Test 1] 测试浏览器打开...');
    let channel = null;
    try {
        channel = await BrowserChannel.open({
            proxy: false,
            region: 'US',
            startUrl: 'https://chatgpt.com/auth/login',
            verifyProxy: false
        });
        
        const page = await channel.getPage();
        console.log(`[Test 1] ✅ 浏览器已打开，窗口ID: ${channel.windowId}`);
        
        // 2. 导航到登录页
        console.log('\n[Test 2] 导航到登录页...');
        await page.goto('https://chatgpt.com/auth/login', { 
            waitUntil: 'domcontentloaded', 
            timeout: 30000 
        });
        await page.waitForTimeout(3000);
        
        const url = page.url();
        console.log(`[Test 2] ✅ 当前 URL: ${url}`);
        
        // 3. 检查页面元素
        console.log('\n[Test 3] 检查页面元素...');
        
        // 检查邮箱输入框
        const emailInput = page.locator('input[type="email"], input[name="email"]').first();
        const emailVisible = await emailInput.isVisible().catch(() => false);
        console.log(`[Test 3] 邮箱输入框可见: ${emailVisible}`);
        
        // 检查登录按钮
        const submitBtn = page.locator('button[type="submit"]').first();
        const btnVisible = await submitBtn.isVisible().catch(() => false);
        console.log(`[Test 3] 提交按钮可见: ${btnVisible}`);
        
        // 4. 如果已登录，测试获取 session
        if (url.includes('chatgpt.com') && !url.includes('/auth/')) {
            console.log('\n[Test 4] 检测到已登录，测试获取 session...');
            
            // 测试从页面提取
            const pageSession = await extractSessionFromPage(page);
            if (pageSession && pageSession.user) {
                console.log(`[Test 4] ✅ 页面提取成功:`);
                console.log(`       用户: ${pageSession.user.name}`);
                console.log(`       邮箱: ${pageSession.user.email}`);
                console.log(`       Plan: ${pageSession.account?.planType}`);
            } else {
                console.log('[Test 4] ⚠️ 页面提取失败');
            }
            
            // 测试从 API 获取
            const apiSession = await fetchSessionFromApi(page);
            if (apiSession && apiSession.user) {
                console.log('\n[Test 4] ✅ API 获取成功:');
                console.log(`       用户: ${apiSession.user.name}`);
                console.log(`       邮箱: ${apiSession.user.email}`);
                console.log(`       Plan: ${apiSession.account?.planType}`);
                console.log(`       AccessToken 长度: ${(apiSession.accessToken || '').length}`);
                console.log(`       SessionToken 长度: ${(apiSession.sessionToken || '').length}`);
            } else {
                console.log('[Test 4] ⚠️ API 获取失败');
            }
        } else {
            console.log('\n[Test 4] ⏳ 未登录状态，请手动登录后继续测试...');
            console.log('[Test 4] 当前页面需要手动操作完成登录');
            console.log('[Test 4] 登录后告诉我继续测试 session 获取');
            
            // 等待用户手动登录
            await new Promise(r => setTimeout(r, 120000)); // 等待2分钟
        }
        
        // 5. 测试完成后截图
        await page.screenshot({ path: `test_final_${Date.now()}.png`, fullPage: true });
        console.log('\n[Test 5] ✅ 截图已保存');
        
    } catch (error) {
        console.error(`[Test] ❌ 测试失败: ${error.message}`);
    } finally {
        if (channel) {
            await channel.close();
            console.log('\n[Test] 浏览器已关闭');
        }
    }
    
    await db.close();
}

testLogin().catch(console.error);
