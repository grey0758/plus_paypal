/**
 * 调试脚本：探索 ChatGPT 首页的 Login 按钮
 */
require('dotenv').config();
const pool = require('./browser-pool');

async function debugLoginButton() {
    console.log('[调试] 获取 JP 窗口...');
    const { browser, page, windowId } = await pool.acquire('JP');
    try {
        console.log('[调试] 导航到 chatgpt.com...');
        await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(5000);
        console.log('[调试] 当前URL:', page.url());
        console.log('[调试] title:', await page.title());

        // 截图看看
        await page.screenshot({ path: 'debug_homepage.png' });
        console.log('[调试] 已截图: debug_homepage.png');

        // 探索页面上的所有可见链接/按钮文本
        const allButtons = await page.evaluate(() => {
            const els = document.querySelectorAll('a, button');
            return Array.from(els)
                .filter(el => el.offsetParent !== null)
                .map(el => ({
                    tag: el.tagName,
                    text: (el.textContent || '').trim().substring(0, 50),
                    href: el.href || '',
                    className: el.className?.substring(0, 80),
                    dataTestid: el.getAttribute('data-testid') || ''
                }));
        });
        console.log('\n[调试] 页面上的按钮/链接:');
        allButtons.slice(0, 30).forEach(b => {
            if (b.text) console.log(`  [${b.tag}] "${b.text}" | testid="${b.dataTestid}" | href="${b.href}"`);
        });

        // 用 Playwright 尝试找登录相关元素
        console.log('\n[调试] Playwright 查找:');
        const textContent = await page.content();
        const loginTexts = ['log in', 'login', 'sign in', 'sign up', 'register', '注册'];
        for (const t of loginTexts) {
            const count = (textContent.toLowerCase().match(new RegExp(t, 'g')) || []).length;
            console.log(`  "${t}" 出现次数: ${count}`);
        }

        // 尝试用 getByRole 找
        try {
            const loginBtn = page.getByRole('link', { name: /log.?in/i }).or(page.getByRole('button', { name: /log.?in/i }));
            const count = await loginBtn.count();
            console.log(`  getByRole 找到: ${count} 个`);
        } catch(e) {
            console.log(`  getByRole 错误: ${e.message}`);
        }

    } finally {
        await pool.release(browser, windowId);
    }
}

debugLoginButton().catch(e => { console.error('[Fatal]', e.message); process.exit(1); });
