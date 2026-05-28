# GPT PayPal Module

ChatGPT Plus PayPal 长链接获取模块 - 整合登录、Session获取、Checkout Session创建

## 模块结构

```
gpt-paypal-module/
├── index.js      # 主模块（整合所有功能）
├── example.js    # 使用示例
├── test.js      # 测试脚本
└── README.md    # 本文档
```

## 功能特性

- **自动登录**: 使用 wremail 邮箱 API 获取验证码自动登录
- **Session 获取**: 获取 ChatGPT accessToken 和 sessionToken
- **PayPal 长链接**: 创建 Stripe Checkout Session 生成 PayPal 支付长链接
- **数据持久化**: 自动保存到数据库
- **错误处理**: 完善的错误处理和重试机制

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

在 `.env` 文件中配置数据库连接和 API 凭证：

```env
# 数据库
DB_HOST=103.73.161.157
DB_PORT=3306
DB_USER=plus_app
DB_PASSWORD=your_password
DB_NAME=plus_papay

# wremail Email API (可选)
WREMAIL_API_BASE=http://wremail.cc
```

### 3. 运行测试

```bash
node test.js
```

## 使用方法

### 方式1: 从数据库获取邮箱并运行

```javascript
const { runLoginAndCheckout } = require('./gpt-paypal-module');
const db = require('./db');

async function main() {
    // 获取可用邮箱
    const emailData = await db.getAvailableEmail();
    
    if (emailData) {
        const { email, password, client_id, refresh_token } = emailData;
        
        // 锁定邮箱
        await db.lockEmail(email, 'test-session');
        
        // 运行完整流程
        const result = await runLoginAndCheckout(email, {
            emailCredentials: { client_id, refresh_token },
            password: password || ''
        });
        
        if (result.success) {
            console.log('PayPal URL:', result.checkout?.url);
        }
    }
}
```

### 方式2: 使用指定邮箱

```javascript
const { runLoginAndCheckout } = require('./gpt-paypal-module');

const result = await runLoginAndCheckout('test@example.com', {
    emailCredentials: {
        client_id: 'your_client_id',
        refresh_token: 'your_refresh_token'
    }
});

if (result.success) {
    console.log('PayPal URL:', result.checkout?.url);
}
```

### 方式3: 单独使用 Checkout 功能

```javascript
const { BrowserChannel, createCheckoutSession, fetchSessionFromNewTab } = require('./gpt-paypal-module');

const channel = await BrowserChannel.open({ scope: 'openai' });
const page = await channel.getPage();

// 获取已登录的 session
const sessionData = await fetchSessionFromNewTab(page);

// 创建 Checkout
const checkoutData = await createCheckoutSession(page, sessionData.accessToken);
console.log('PayPal URL:', checkoutData?.url);

await channel.close();
```

## API 参考

### runLoginAndCheckout(email, options)

完整登录 + 生成 PayPal 长链接流程。

**参数:**
- `email` (string): 邮箱地址
- `options` (object): 配置选项
  - `emailCredentials` (object): wremail API 凭证
    - `client_id`: API Client ID
    - `refresh_token`: API Refresh Token
  - `password` (string): 邮箱密码（可选）
  - `proxyUrl` (string): 代理 URL（可选）
  - `region` (string): 地区（默认 'US'）
  - `sessionId` (string): 会话 ID

**返回:**
```javascript
{
    success: true,
    email: 'user@example.com',
    sessionId: 'gpt-pay-1234567890',
    session: {
        user: { id, name, email },
        account: { id, planType },
        accessToken: 'eyJhbGci...',
        sessionToken: 'eyJhbGci...',
        expires: '2026-08-20T18:46:33.205Z'
    },
    checkout: {
        checkout_session_id: 'cs_live_xxx',
        url: 'https://pay.openai.com/c/pay/xxx#...',
        ui_mode: 'hosted',
        processor_entity: 'openai_llc',
        payment_status: 'unpaid'
    },
    exportPath: '/path/to/export/file.json'
}
```

### createCheckoutSession(page, accessToken)

创建 Checkout Session 并生成 PayPal 长链接。

**参数:**
- `page`: Playwright Page 对象
- `accessToken`: 从 `/api/auth/session` 获取的 accessToken

**返回:**
```javascript
{
    checkout_session_id: 'cs_live_xxx',
    url: 'https://pay.openai.com/c/pay/xxx#...',
    ui_mode: 'hosted',
    processor_entity: 'openai_llc',
    payment_status: 'unpaid',
    client_secret: 'cs_live_xxx_secret_xxx'
}
```

### fetchSessionFromNewTab(page)

从新标签页获取 Session 数据。

**参数:**
- `page`: Playwright Page 对象

**返回:**
```javascript
{
    user: { id, name, email },
    account: { id, planType },
    accessToken: 'eyJhbGci...',
    sessionToken: 'eyJhbGci...',
    expires: '2026-08-20T18:46:33.205Z'
}
```

## 数据库表

模块会自动创建以下表：

### checkout_sessions

| 字段 | 类型 | 说明 |
|------|------|------|
| checkout_session_id | VARCHAR(255) | Stripe Session ID |
| paypal_url | TEXT | 完整 PayPal 长链接 |
| ui_mode | VARCHAR(50) | hosted / custom |
| processor_entity | VARCHAR(100) | openai_llc / openai_ie |
| status | ENUM | pending / completed / expired |
| expires_at | DATETIME | 过期时间 |

## PayPal 长链接格式

**Hosted 模式 (美国账号):**
```
https://pay.openai.com/c/pay/{checkout_session_id}#{fragment}
```

**Custom 模式 (EU 账号):**
```
https://chatgpt.com/checkout/{processor_entity}/{checkout_session_id}
```

## 地区注入

| country | currency | processor_entity | 链接类型 |
|---------|----------|-----------------|---------|
| US | USD | openai_llc | 长链接 ✅ |
| GB | GBP | openai_llc | 长链接 |
| DE | EUR | openai_ie | 短链接 |
| FR | EUR | openai_ie | 短链接 |

## 错误处理

| HTTP 状态 | 错误 | 原因 |
|-----------|------|------|
| 400 | not_eligible | 账号无升级权限 |
| 401 | Unauthorized | Token 过期 |
| 403 | Cloudflare | 直接用 axios 请求被拦截 |
| 200 + url: null | EU 账号 | Custom 模式 |

## 导出文件

运行后会在 `exports/` 目录生成：

- `{email}_complete.json` - 完整数据
- `{email}_paypal.txt` - PayPal 长链接

## 许可

MIT License
