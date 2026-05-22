/**
 * 信用卡信息模块
 * 
 * 提供测试用信用卡信息
 * 后续可扩展为从数据库或配置文件获取真实信用卡信息
 */

const CONFIG = {
    // 测试信用卡信息
    testCards: [
        {
            cardNumber: '4859540139978604',
            expiryMonth: '03',
            expiryYear: '30',
            cvv: '607',
            cardholderName: 'Charles Powers',
            address: '5721 Providence Church Rd',
            addressLine2: 'Ferrum, VA 24088',
            city: 'Ferrum',
            state: 'VA',
            zip: '24088',
            country: 'US'
        }
    ],
    
    // 真实信用卡信息（从环境变量或数据库获取）
    realCard: null
};

/**
 * 获取信用卡信息
 * 优先返回真实信用卡，没有则返回测试卡
 * 
 * @param {Object} options - 配置选项
 * @param {boolean} options.useTest - 是否使用测试卡
 * @returns {Object} 信用卡信息
 */
function getCreditCardInfo(options = {}) {
    const { useTest = true } = options;
    
    // 如果配置了真实卡且不使用测试卡，返回真实卡
    if (CONFIG.realCard && !useTest) {
        return CONFIG.realCard;
    }
    
    // 返回测试卡
    return CONFIG.testCards[0];
}

/**
 * 格式化卡号（添加空格）
 */
function formatCardNumber(cardNumber) {
    return cardNumber.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/**
 * 验证信用卡信息
 */
function validateCardInfo(cardInfo) {
    const required = ['cardNumber', 'expiryMonth', 'expiryYear', 'cvv', 'cardholderName'];
    
    for (const field of required) {
        if (!cardInfo[field]) {
            return { valid: false, error: `缺少必填字段: ${field}` };
        }
    }
    
    // 验证卡号长度
    if (cardInfo.cardNumber.replace(/\s/g, '').length < 13) {
        return { valid: false, error: '卡号长度不正确' };
    }
    
    // 验证 CVV
    if (!/^\d{3,4}$/.test(cardInfo.cvv)) {
        return { valid: false, error: 'CVV 格式不正确' };
    }
    
    return { valid: true };
}

/**
 * 从环境变量加载真实信用卡信息
 */
function loadFromEnv() {
    if (process.env.CREDIT_CARD_NUMBER) {
        CONFIG.realCard = {
            cardNumber: process.env.CREDIT_CARD_NUMBER,
            expiryMonth: process.env.CREDIT_CARD_EXPIRY_MONTH || '12',
            expiryYear: process.env.CREDIT_CARD_EXPIRY_YEAR || '2030',
            cvv: process.env.CREDIT_CARD_CVV,
            cardholderName: process.env.CREDIT_CARD_HOLDER,
            address: process.env.CREDIT_CARD_ADDRESS,
            addressLine2: process.env.CREDIT_CARD_ADDRESS_LINE2,
            city: process.env.CREDIT_CARD_CITY,
            state: process.env.CREDIT_CARD_STATE,
            zip: process.env.CREDIT_CARD_ZIP,
            country: process.env.CREDIT_CARD_COUNTRY || 'US'
        };
    }
}

// 初始化时加载环境变量
loadFromEnv();

module.exports = {
    CONFIG,
    getCreditCardInfo,
    formatCardNumber,
    validateCardInfo
};
