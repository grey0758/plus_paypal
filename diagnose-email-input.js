/**
 * diagnose-email-input.js
 * 诊断邮箱输入框选择器是否正确
 */
const { chromium } = require('playwright');
const bitbrowser = require('./bitbrowser-module/index');

(async () => {
    console.log('BitBrowser 打开窗口...');
    const { browser, windowId } = await bitbrowser.openBrowser('');
    const page = (await browser.contexts())[0].newPage();
    await page.goto('https://chatgpt.com/auth/login', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);

    const inputs = await page.evaluate(() => {
        const all = document.querySelectorAll('input');
        return Array.from(all).map(el => ({
            type: el.type, name: el.name, id: el.id,
            autocomplete: el.autocomplete, placeholder: el.placeholder,
            visible: el.offsetParent !== null
        }));
    });
    console.log('INPUT 元素:', JSON.stringify(inputs, null, 2));

    const bodyText = await page.evaluate(() => document.body.innerText.substring(0, 500));
    console.log('BODY 文字:', bodyText);

    const selectors = ['input[type="email"]', 'input[name="email"]', 'input[autocomplete="username"]', 'input[autocomplete="email"]', 'input[inputmode="email"]'];
    for (const sel of selectors) {
        const count = await page.locator(sel).count();
        console.log(`选择器 ${sel}: count=${count}`);
    }

    await browser.close();
    await bitbrowser.closeAndDeleteWindow(windowId);
})().catch(e => { console.error(e.message); process.exit(1); });
