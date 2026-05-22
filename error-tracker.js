/**
 * 错误追踪和日志系统
 * 提供完整的错误追踪、HTML 快照保存、日志记录功能
 */

const fs = require('fs');
const path = require('path');
const db = require('./db');

// 快照保存目录
const SNAPSHOT_DIR = path.join(__dirname, 'snapshots');

// 确保目录存在
if (!fs.existsSync(SNAPSHOT_DIR)) {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
}

/**
 * 保存页面 HTML 快照
 */
async function saveHtmlSnapshot(sessionId, stepName, page, extraData = {}) {
    if (!page || page.isClosed()) {
        console.warn('[ErrorTracker] 无法保存快照: page 已关闭');
        return null;
    }
    
    try {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `${sessionId}_${stepName}_${timestamp}.html`;
        const filepath = path.join(SNAPSHOT_DIR, filename);
        
        // 获取 HTML 内容
        const htmlContent = await page.content();
        
        // 获取额外信息
        const url = page.url();
        const title = await page.title();
        const cookies = await page.context().cookies().catch(() => []);
        
        // 获取 localStorage
        let localStorage = {};
        try {
            localStorage = await page.evaluate(() => {
                const result = {};
                for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i);
                    result[key] = localStorage.getItem(key);
                }
                return result;
            });
        } catch (e) {}
        
        // 保存 HTML 文件
        fs.writeFileSync(filepath, htmlContent, 'utf-8');
        
        const snapshotInfo = {
            filepath,
            filename,
            url,
            title,
            cookiesCount: cookies.length,
            localStorageKeys: Object.keys(localStorage).length
        };
        
        console.log(`[ErrorTracker] HTML 快照已保存: ${filename}`);
        
        // 保存到数据库
        try {
            await db.saveErrorSnapshot(
                sessionId,
                stepName,
                extraData.errorMessage || '保存快照',
                extraData.errorCode || null,
                htmlContent,
                filepath,
                {
                    url,
                    pageTitle: title,
                    cookies,
                    localStorage,
                    userAgent: extraData.userAgent || null,
                    viewport: extraData.viewport || null,
                    email: extraData.email || null
                }
            );
        } catch (dbError) {
            console.warn(`[ErrorTracker] 保存快照到数据库失败: ${dbError.message}`);
        }
        
        return snapshotInfo;
    } catch (error) {
        console.error(`[ErrorTracker] 保存 HTML 快照失败: ${error.message}`);
        return null;
    }
}

/**
 * 保存截图
 */
async function saveScreenshot(sessionId, stepName, page, extraData = {}) {
    if (!page || page.isClosed()) {
        console.warn('[ErrorTracker] 无法保存截图: page 已关闭');
        return null;
    }
    
    try {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `${sessionId}_${stepName}_${timestamp}.png`;
        const filepath = path.join(SNAPSHOT_DIR, filename);
        
        await page.screenshot({
            path: filepath,
            fullPage: true
        });
        
        console.log(`[ErrorTracker] 截图已保存: ${filename}`);
        return { filepath, filename };
    } catch (error) {
        console.error(`[ErrorTracker] 保存截图失败: ${error.message}`);
        return null;
    }
}

/**
 * 记录操作日志到数据库
 */
async function log(level, source, operation, message = null, details = null) {
    try {
        await db.logOperation(level, source, operation, message, details);
    } catch (error) {
        // 数据库日志失败不影响主流程
        console.warn(`[ErrorTracker] 数据库日志记录失败: ${error.message}`);
    }
}

/**
 * 错误处理类
 */
class LoginError extends Error {
    constructor(message, code = null, step = null, details = null) {
        super(message);
        this.name = 'LoginError';
        this.code = code;
        this.step = step;
        this.details = details;
        this.timestamp = new Date();
    }
    
    toJSON() {
        return {
            name: this.name,
            message: this.message,
            code: this.code,
            step: this.step,
            details: this.details,
            timestamp: this.timestamp.toISOString(),
            stack: this.stack
        };
    }
}

/**
 * 完整的错误处理流程
 */
async function handleError(sessionId, stepName, error, page, options = {}) {
    const {
        saveSnapshot = true,
        saveScreenshot = true,
        email = null,
        userAgent = null,
        viewport = null
    } = options;
    
    const errorMessage = error?.message || String(error);
    const errorCode = error?.code || 'UNKNOWN_ERROR';
    
    console.error(`[ErrorTracker] ❌ 错误 [${stepName}]: ${errorMessage}`);
    if (errorCode) {
        console.error(`[ErrorTracker] 错误代码: ${errorCode}`);
    }
    
    let snapshotInfo = null;
    let screenshotInfo = null;
    
    // 保存 HTML 快照
    if (saveSnapshot && page) {
        try {
            snapshotInfo = await saveHtmlSnapshot(sessionId, stepName, page, {
                errorMessage,
                errorCode,
                email,
                userAgent,
                viewport
            });
        } catch (e) {
            console.warn(`[ErrorTracker] 保存快照时出错: ${e.message}`);
        }
    }
    
    // 保存截图
    if (saveScreenshot && page) {
        try {
            screenshotInfo = await saveScreenshot(sessionId, stepName, page, {
                errorMessage,
                errorCode,
                email
            });
        } catch (e) {
            console.warn(`[ErrorTracker] 保存截图时出错: ${e.message}`);
        }
    }
    
    // 记录错误日志到数据库
    try {
        await db.saveErrorSnapshot(
            sessionId,
            stepName,
            errorMessage,
            errorCode,
            snapshotInfo ? fs.readFileSync(snapshotInfo.filepath, 'utf-8').substring(0, 500000) : null,
            screenshotInfo?.filepath,
            {
                url: page ? page.url() : null,
                pageTitle: page ? await page.title().catch(() => null) : null,
                email,
                userAgent,
                viewport
            }
        );
    } catch (e) {
        console.warn(`[ErrorTracker] 记录错误到数据库失败: ${e.message}`);
    }
    
    // 记录操作日志
    await log('error', 'error-tracker', 'handleError', errorMessage, {
        sessionId,
        stepName,
        errorCode,
        snapshotFile: snapshotInfo?.filename,
        screenshotFile: screenshotInfo?.filename
    });
    
    return {
        error,
        errorMessage,
        errorCode,
        snapshotInfo,
        screenshotInfo
    };
}

/**
 * 步骤日志记录器
 */
class StepLogger {
    constructor(sessionId, dbModule) {
        this.sessionId = sessionId;
        this.db = dbModule;
        this.steps = [];
        this.currentStep = null;
    }
    
    /**
     * 开始一个步骤
     */
    async startStep(stepName, stepOrder, message = null) {
        const step = {
            name: stepName,
            order: stepOrder,
            status: 'running',
            startTime: Date.now(),
            message
        };
        
        this.currentStep = step;
        this.steps.push(step);
        
        console.log(`[StepLogger] ▶️  开始步骤: ${stepName}`);
        
        try {
            await this.db.logLoginStep(
                this.sessionId,
                stepName,
                stepOrder,
                'running',
                message
            );
        } catch (e) {
            console.warn(`[StepLogger] 记录步骤开始失败: ${e.message}`);
        }
        
        return step;
    }
    
    /**
     * 步骤完成
     */
    async completeStep(message = null, details = null) {
        if (!this.currentStep) return;
        
        this.currentStep.status = 'completed';
        this.currentStep.endTime = Date.now();
        this.currentStep.duration = this.currentStep.endTime - this.currentStep.startTime;
        this.currentStep.message = message;
        
        console.log(`[StepLogger] ✅ 完成步骤: ${this.currentStep.name} (${this.currentStep.duration}ms)`);
        
        try {
            await this.db.updateStepStatus(
                this.sessionId,
                this.currentStep.name,
                'completed',
                message,
                details
            );
        } catch (e) {
            console.warn(`[StepLogger] 记录步骤完成失败: ${e.message}`);
        }
        
        this.currentStep = null;
    }
    
    /**
     * 步骤失败
     */
    async failStep(message = null, error = null) {
        if (!this.currentStep) return;
        
        this.currentStep.status = 'failed';
        this.currentStep.endTime = Date.now();
        this.currentStep.duration = this.currentStep.endTime - this.currentStep.startTime;
        this.currentStep.message = message;
        this.currentStep.error = error;
        
        console.log(`[StepLogger] ❌ 失败步骤: ${this.currentStep.name} (${this.currentStep.duration}ms)`);
        
        try {
            await this.db.updateStepStatus(
                this.sessionId,
                this.currentStep.name,
                'failed',
                message,
                error ? { error: error.message, code: error.code } : null
            );
        } catch (e) {
            console.warn(`[StepLogger] 记录步骤失败失败: ${e.message}`);
        }
        
        this.currentStep = null;
    }
    
    /**
     * 跳过步骤
     */
    async skipStep(message = null) {
        if (!this.currentStep) return;
        
        this.currentStep.status = 'skipped';
        this.currentStep.endTime = Date.now();
        this.currentStep.duration = this.currentStep.endTime - this.currentStep.startTime;
        this.currentStep.message = message;
        
        console.log(`[StepLogger] ⏭️  跳过步骤: ${this.currentStep.name}`);
        
        try {
            await this.db.updateStepStatus(
                this.sessionId,
                this.currentStep.name,
                'skipped',
                message
            );
        } catch (e) {
            console.warn(`[StepLogger] 记录步骤跳过失败: ${e.message}`);
        }
        
        this.currentStep = null;
    }
    
    /**
     * 获取所有步骤
     */
    getSteps() {
        return this.steps;
    }
}

/**
 * 创建步骤日志记录器
 */
function createStepLogger(sessionId) {
    return new StepLogger(sessionId, db);
}

/**
 * 导出快照列表
 */
function listSnapshots(limit = 50) {
    const files = fs.readdirSync(SNAPSHOT_DIR)
        .filter(f => f.endsWith('.html') || f.endsWith('.png'))
        .sort((a, b) => b.localeCompare(a))
        .slice(0, limit);
    
    return files.map(f => {
        const filepath = path.join(SNAPSHOT_DIR, f);
        const stats = fs.statSync(filepath);
        return {
            filename: f,
            filepath,
            size: stats.size,
            createdAt: stats.birthtime,
            modifiedAt: stats.mtime
        };
    });
}

/**
 * 读取快照内容
 */
function readSnapshot(filename) {
    const filepath = path.join(SNAPSHOT_DIR, filename);
    if (!fs.existsSync(filepath)) {
        return null;
    }
    return fs.readFileSync(filepath, 'utf-8');
}

module.exports = {
    // 快照操作
    saveHtmlSnapshot,
    saveScreenshot,
    
    // 日志操作
    log,
    
    // 错误处理
    LoginError,
    handleError,
    
    // 步骤日志
    StepLogger,
    createStepLogger,
    
    // 快照管理
    listSnapshots,
    readSnapshot,
    SNAPSHOT_DIR
};
