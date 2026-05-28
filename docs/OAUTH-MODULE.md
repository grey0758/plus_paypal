# OAuth 登录模块

## 概述

从旧项目 `oauth_login.js` 提取并使用本项目模块重写的 OAuth 登录模块。

## 核心功能

- **BitBrowser 指纹浏览器** - 使用本机 BitBrowser 模块自动代理 US
- **最强指纹模式** - 关闭浏览器时删除窗口，确保指纹纯净
- **手机号验证** - 使用本机数据库模块获取 OAuth 手机号和验证码
- **邮箱验证码** - 使用 wremail API 获取邮箱验证码
- **OAuth 回调** - 启动本地回调服务器获取授权码
- **Token 交换** - 使用 PKCE 协议交换 access_token 和 refresh_token
- **协议文件导出** - 导出 CPA 和 sub2api 协议文件

## 最终产物

### 1. CPA 协议文件

位置: `product_files/cpa/{邮箱}.json`

```json
{
  "type": "codex",
  "email": "user@example.com",
  "expired": "2026-05-23T11:30:00+08:00",
  "id_token": "...",
  "account_id": "...",
  "access_token": "...",
  "last_refresh": "2026-05-23T10:30:00+08:00",
  "refresh_token": "..."
}
```

### 2. Sub2API 协议文件

位置: `product_files/sub2api/{邮箱}.json`

```json
{
  "exported_at": "2026-05-23T10:30:00.000Z",
  "proxies": [],
  "accounts": [{
    "name": "user@example.com",
    "platform": "openai",
    "type": "oauth",
    "credentials": {
      "access_token": "...",
      "chatgpt_account_id": "...",
      "chatgpt_user_id": "...",
      "expires_at": 1747978200,
      "refresh_token": "..."
    },
    "extra": {
      "email": "user@example.com",
      "sub": "..."
    },
    "plan_type": "plus"
  }]
}
```

## 文件结构

```
plus_paypal/
├── oauth-module.js        # OAuth 核心模块
├── oauth-runner.js        # 入口文件
├── browser-channel.js     # 浏览器通道模块
├── bitbrowser-module.js   # BitBrowser 指纹浏览器模块
├── wremail-module.js     # 邮箱验证码获取模块
├── database-module.js     # 数据库操作模块
├── proxy-module.js       # 代理配置模块
└── product_files/        # 协议文件输出目录
    ├── cpa/              # CPA 协议文件
    └── sub2api/          # Sub2API 协议文件
```

## 使用方法

### 方式一: 使用指定邮箱登录

```bash
node oauth-runner.js login <邮箱> [clientId] [refreshToken] [proxyUrl]
```

示例:

```bash
node oauth-runner.js login user@example.com your_client_id your_refresh_token
```

### 方式二: 从邮箱池登录

从数据库获取可用邮箱并登录:

```bash
node oauth-runner.js pool
```

### 方式三: 批量登录

```bash
node oauth-runner.js batch [数量]
```

示例:

```bash
node oauth-runner.js batch 10
```

### 方式四: 作为模块使用

```javascript
const { runOAuthFlow } = require('./oauth-module');

const result = await runOAuthFlow('user@example.com', {
    emailCredentials: {
        client_id: 'your_client_id',
        refresh_token: 'your_refresh_token'
    },
    proxyUrl: 'socks5://proxy:port',
    region: 'US'
});

if (result.success) {
    console.log('CPA 文件:', result.cpaFile);
    console.log('Sub2API 文件:', result.sub2apiFile);
}
```

## 环境变量配置

在 `.env` 文件中配置:

```env
# 数据库配置
DB_HOST=103.73.161.157
DB_PORT=3306
DB_USER=plus_app
DB_PASSWORD=cwaQT9Zi2WkGHABtzrs5JuUMv1pb
DB_NAME=plus_papay

# BitBrowser 配置
BITBROWSER_API_URL=http://127.0.0.1:54345

# 邮箱 API 配置
WREMAIL_API_BASE=http://wremail.cc
POOL_EMAIL_CLIENT_ID=your_client_id
POOL_EMAIL_REFRESH_TOKEN=your_refresh_token

# 代理配置
OPENAI_PROXY=socks5://proxy:port
```

## 数据库表结构

### oauth_phones 表

存储 OAuth 登录使用的手机号:

```sql
CREATE TABLE oauth_phones (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(20) NOT NULL,
    phone_prefix VARCHAR(10) DEFAULT '+1',
    api_key VARCHAR(255),
    api_url VARCHAR(500),
    country VARCHAR(10) DEFAULT 'us',
    in_use TINYINT DEFAULT 0,
    status VARCHAR(20) DEFAULT '正常',
    usage_count INT DEFAULT 0,
    success_count INT DEFAULT 0,
    fail_count INT DEFAULT 0,
    last_used_at DATETIME,
    last_success_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_in_use (in_use),
    INDEX idx_status (status)
);
```

### pool_emails 表

存储邮箱资产:

```sql
CREATE TABLE pool_emails (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password VARCHAR(255),
    client_id VARCHAR(255),
    refresh_token TEXT,
    is_active TINYINT DEFAULT 1,
    in_use TINYINT DEFAULT 0,
    registered TINYINT DEFAULT 0,
    locked_at DATETIME,
    locked_by VARCHAR(100),
    registered_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_in_use (in_use),
    INDEX idx_registered (registered)
);
```

## OAuth 流程说明

```
1. 启动回调服务器 (localhost:1455)
   ↓
2. 打开 BitBrowser 浏览器（最强指纹模式）
   ↓
3. 导航到 OAuth 授权页
   ↓
4. 输入邮箱，等待验证码
   ↓
5. 通过 wremail API 获取邮箱验证码
   ↓
6. 提交验证码
   ↓
7. (可选) 检测手机验证，使用 oauth_phones 获取验证码
   ↓
8. 点击授权确认
   ↓
9. 回调服务器接收 code
   ↓
10. 使用 PKCE code_verifier 换取 Token
    ↓
11. 导出 CPA 和 sub2api 协议文件
    ↓
12. 关闭浏览器（删除窗口确保指纹纯净）
```

## 测试模块

运行测试脚本验证所有模块是否正确加载:

```bash
node test-oauth-module.js
```

## 故障排除

### 问题: BitBrowser 连接被拒绝

确保 BitBrowser 已启动并运行在 `http://127.0.0.1:54345`

### 问题: 邮箱验证码获取失败

检查:
1. `POOL_EMAIL_CLIENT_ID` 和 `POOL_EMAIL_REFRESH_TOKEN` 配置正确
2. 邮箱可以收到 OpenAI 邮件
3. IMAP API 服务可用

### 问题: 手机验证失败

检查 `oauth_phones` 表:
1. 有可用的手机号 (`in_use=0`, `status='正常'`)
2. `api_url` 和 `api_key` 配置正确
3. 手机可以接收短信

### 问题: Token 交换失败

可能原因:
1. OAuth code 已过期（60秒内有效）
2. PKCE verifier 不匹配
3. 账号已被封禁

## License

Internal use only.
