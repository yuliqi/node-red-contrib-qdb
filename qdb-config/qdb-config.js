// qdb-config.js

module.exports = function(RED) {
    function QDBConfigNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;

        // 从节点 credentials 获取通用凭据
        const credentials = node.credentials || {};
        node.user = config.user || credentials.user || credentials.username;
        node.pass = credentials.password || credentials.pass || null;

        node.config = buildKnexInstance(config, { user: node.user, password: node.pass });
    }

    RED.nodes.registerType('qdb-config', QDBConfigNode, {
        credentials: {
            password: { type: "password" },
            user: { type: "text" } // 可选，方便多账号
        }
    });
};

/**
 * 构建 Knex 实例
 * @param {object} config 前端提交的配置
 * @param {object} credentials 凭据对象
 * @returns {object} Knex 实例
 */
function buildKnexInstance(config, credentials = {}) {
    if (!config || !config.dbType) throw new Error("dbType 必填");

    const pool = safeParseJSON(config.pool, { min: 0, max: 20 });
    const options = safeParseJSON(config.options, {});
    const additionalConf = safeParseJSON(config.additionalConf, {});

    const dbType = config.dbType.toLowerCase();
    let connection = {};
    let knexConfig = { client: dbType, pool,compileSqlOnError: false, ...additionalConf };

    const user = config.user || credentials.user || credentials.username;
    const password = credentials.password || credentials.pass || null;
    // 布尔值统一处理函数
    const toBool = val => val === true || val === 'true';

    switch(dbType) {
        case 'mysql':
            knexConfig.client = 'mysql2';
            connection = { host: config.host || '127.0.0.1', port: config.port || 3306, user, password, database: config.database, ...options };
            break;
        case 'pg':
            connection = { host: config.host || '127.0.0.1', port: config.port || 5432, user, password, database: config.database, ssl: toBool(config.ssl) ? { rejectUnauthorized: false } : false, ...options };
            if (Array.isArray(config.searchPath)) knexConfig.searchPath = config.searchPath;
            break;
        case 'mssql':
            connection = { server: config.host || '127.0.0.1', port: config.port || 1433, user, password, database: config.database, options: options };
            knexConfig.acquireConnectionTimeout = 60000;//获取连接超时
            break;
        case 'oracledb':
            if (config.tns && config.tns.trim()) {
                connection = { user, password, connectString: config.tns, ...options };
            } else {
                connection = { user, password, connectString: `${config.host || '127.0.0.1'}:${config.port || 1521}/${config.database}`, ...options };
            }
            break;
        case 'sqlite3':
            connection = { filename: config.filename || ':memory:', ...options };
            knexConfig.useNullAsDefault = true;
            break;
        default:
            throw new Error(`不支持的 dbType: ${dbType}`);
    }

    knexConfig.connection = connection;
    return knexConfig;
}

/**
 * 安全解析 JSON
 */
function safeParseJSON(str, defaultVal = {}) {
    try { return str ? JSON.parse(str) : defaultVal; } catch (e) { return defaultVal; }
}
