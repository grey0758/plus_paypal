/**
 * 测试 PayPal 长链接生成
 * 使用 Playwright 浏览器上下文 + 手动登录
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const { extractFragmentFromClientSecret } = require('./gpt-payment');

async function testGeneratePaypalLink() {
    console.log('='.repeat(60));
    console.log('[Test] 测试 PayPal 长链接生成');
    console.log('='.repeat(60));

    // 从导出文件获取 session 数据
    console.log('\n[Step 1] 从导出文件获取 session 数据...');
    
    const exportDir = path.join(__dirname, 'exports');
    const files = fs.readdirSync(exportDir).filter(f => f.endsWith('_raw.json')).sort().reverse();
    
    if (files.length === 0) {
        console.error('[Error] 没有找到导出文件，请先运行 test-pool.js');
        return;
    }
    
    const latestFile = files[0];
    const filePath = path.join(exportDir, latestFile);
    const sessionData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    
    const email = sessionData.user?.email || latestFile.replace('_raw.json', '').replace(/_outlook_com/g, '@outlook.com').replace(/_/g, '.');
    
    console.log(`[Step 1] 文件: ${latestFile}`);
    console.log(`[Step 1] Email: ${email}`);
    console.log(`[Step 1] 当前 Plan: ${sessionData.account?.planType || 'N/A'}`);
    
    let channel = null;
    let page = null;
    
    try {
        // 2. 打开浏览器
        console.log('\n[Step 2] 打开浏览器...');
        channel = await BrowserChannel.open({
            scope: 'openai',
            startUrl: 'https://chatgpt.com/auth/login',
            verifyProxy: false
        });
        page = await channel.getPage();
        
        console.log(`[Step 2] 浏览器已打开，窗口ID: ${channel.windowId}`);
        
        // 3. 手动登录或等待登录
        console.log('\n[Step 3] 检查登录状态...');
        
        await page.goto('https://chatgpt.com/auth/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await new Promise(r => setTimeout(r, 3000));
        
        const url = page.url();
        console.log(`[Step 3] 当前 URL: ${url}`);
        
        if (url.includes('/auth/login') || url.includes('login')) {
            console.log('\n[Step 3] 需要登录，请手动登录...');
            console.log('[Step 3] 等待 120 秒让你登录...');
            
            // 等待用户登录
            let loggedIn = false;
            for (let i = 0; i < 120; i++) {
                await new Promise(r => setTimeout(r, 1000));
                const currentUrl = page.url();
                if (!currentUrl.includes('/auth/') && !currentUrl.includes('/login')) {
                    console.log(`\n[Step 3] 检测到登录成功! URL: ${currentUrl}`);
                    loggedIn = true;
                    break;
                }
                if (i % 10 === 0) {
                    console.log(`[Step 3] 等待中... ${120 - i} 秒`);
                }
            }
            
            if (!loggedIn) {
                console.error('[Error] 登录超时');
                return;
            }
        } else {
            console.log('[Step 3] 已登录');
        }
        
        // 等待页面加载
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 3000));
        
        // 4. 发送 checkout 请求
        console.log('\n[Step 4] 创建 Checkout Session...');
        
        // 注入 JS 代码拦截响应
        await page.exposeFunction('onCheckoutResponse', (data) => {
            console.log('[Step 4] 收到 checkout 响应');
            window.__checkoutResponse = data;
        });
        
        // 发送请求
        const checkoutResult = await page.evaluate(async () => {
            try {
                const response = await fetch('https://chatgpt.com/backend-api/payments/checkout', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'Origin': 'https://chatgpt.com',
                        'Referer': 'https://chatgpt.com/'
                    },
                    body: JSON.stringify({
                        entry_point: 'all_plans_pricing_modal',
                        plan_name: 'chatgptplusplan',
                        billing_details: {
                            country: 'US',
                            currency: 'USD'
                        },
                        promo_campaign: {
                            promo_campaign_id: 'plus-1-month-free',
                            is_coupon_from_query_param: false
                        },
                        check_card_proxy: true
                    })
                });
                
                const data = await response.json();
                window.__checkoutResponse = data;
                return { ok: true, status: response.status, data };
            } catch (error) {
                return { ok: false, error: error.message };
            }
        });
        
        if (!checkoutResult.ok) {
            console.error('[Error] Checkout 请求失败:', checkoutResult.error);
            return;
        }
        
        const data = checkoutResult.data;
        
        console.log('\n' + '='.repeat(60));
        console.log('[Result] ✅ Checkout Session 创建成功!');
        console.log('='.repeat(60));
        
        console.log(`\n[Session ID] ${data.checkout_session_id}`);
        console.log(`[Status] ${data.status}`);
        console.log(`[UI Mode] ${data.checkout_ui_mode}`);
        console.log(`[Processor] ${data.processor_entity}`);
        console.log(`[Payment Status] ${data.payment_status}`);
        
        // 5. 提取支付链接
        console.log('\n' + '='.repeat(60));
        console.log('[PayPal 长链接]');
        console.log('='.repeat(60));
        
        let paypalUrl = '';
        
        if (data.url && data.url.includes('#')) {
            paypalUrl = data.url;
            console.log('\n✅ Hosted 模式 (PayPal 长链接):');
        } else if (data.client_secret) {
            const fragment = extractFragmentFromClientSecret(data.client_secret, data.checkout_session_id);
            if (fragment) {
                paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}${fragment}`;
                console.log('\n✅ 从 client_secret 构造 PayPal 长链接:');
            }
        }
        
        if (paypalUrl) {
            console.log(paypalUrl);
            
            // 保存结果
            const resultFile = path.join(exportDir, `paypal_${email.replace(/[@.]/g, '_')}_${Date.now()}.txt`);
            fs.writeFileSync(resultFile, paypalUrl, 'utf-8');
            console.log(`\n[Save] 已保存: ${resultFile}`);
            
            // 保存完整 JSON
            const jsonResult = path.join(exportDir, `checkout_${email.replace(/[@.]/g, '_')}_${Date.now()}.json`);
            fs.writeFileSync(jsonResult, JSON.stringify({
                email,
                checkout_session_id: data.checkout_session_id,
                url: paypalUrl,
                ui_mode: data.checkout_ui_mode,
                processor_entity: data.processor_entity,
                payment_status: data.payment_status,
                client_secret: data.client_secret,
                created_at: new Date().toISOString()
            }, null, 2), 'utf-8');
            console.log(`[Save] 完整数据: ${jsonResult}`);
        } else {
            paypalUrl = `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
            console.log('\n⚠️ Custom 模式 (短链接):');
            console.log(paypalUrl);
        }
        
        console.log('\n' + '='.repeat(60));
        console.log('[Test] 完成!');
        console.log('='.repeat(60));
        
    } catch (error) {
        console.error('\n' + '='.repeat(60));
        console.error('[Error]', error.message);
        console.error('='.repeat(60));
    } finally {
        if (channel) {
            await new Promise(r => setTimeout(r, 5000));
            await channel.close();
            console.log('\n[Cleanup] 浏览器已关闭');
        }
    }
}

// 直接运行
if (require.main === module) {
    testGeneratePaypalLink().catch(console.error);
}

module.exports = { testGeneratePaypalLink };
