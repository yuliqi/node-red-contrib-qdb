const knex = require('knex');

// 缓存所有 Knex 实例，避免重复创建
let _cachedKnexInstances = [];
/**
 * 获取已有实例
 */
const getInstance = (knexConfig) =>
    _cachedKnexInstances.find(item => item.configKey === JSON.stringify(knexConfig));
/**
 * 查找或创建 Knex 实例
 */
const findOrCreateKnexInstance = async (knexConfig, node) => {
    let knexObj = getInstance(knexConfig);
    if (!knexObj) {
        knexObj = {
            instance: null,
            config: knexConfig,
            configKey: JSON.stringify(knexConfig),
            nodes: new Set(),
            connectionIntervalId: null,
            healthy: false, // 健康状态标记
        };
        _cachedKnexInstances.push(knexObj);
    }
    knexObj.nodes.add(node);

    // 创建 Knex 实例（只创建一次）
    if (!knexObj.instance) {
        knexObj.instance = knex(knexConfig);
    }

    // 健康检查
    if (!knexObj.connectionIntervalId) {
        const checkHealth = async () => {
            try {
                // 健康检查
                const client = knexObj.instance.client.config.client;
                if (client === 'oracledb') {
                    await knexObj.instance.raw('SELECT 1 FROM dual');
                } else {
                    await knexObj.instance.select(1); // Knex 内置生成 SQL
                }
                knexObj.healthy = true;
                knexObj.nodes.forEach(n => n.status({ fill: "green", shape: "dot", text: "connected" }));
            } catch (err) {
                console.warn('DB connection failed:', err?.message || err);
                knexObj.healthy = false;
                knexObj.nodes.forEach(n => n.status({ fill: "red", shape: "ring", text: "disconnected" }));

                // // 销毁实例
                // if (knexObj.instance) {
                //     try { await knexObj.instance.destroy(); } catch(e) {}
                //     knexObj.instance = null;
                // }
            }
        };

        // 每 10 秒尝试连接
        knexObj.connectionIntervalId = setInterval(checkHealth, 10000);
        await checkHealth(); // 启动时立即尝试
    }

    return knexObj;
};
/**
 * 删除节点相关的实例引用
 */
const dropRelatedInstances = (node) => {
    for (let i = _cachedKnexInstances.length - 1; i >= 0; i--) {
        const knexObj = _cachedKnexInstances[i];
        if (!knexObj.nodes.has(node)) continue;
        knexObj.nodes.delete(node);

        if (knexObj.nodes.size === 0) {
            if (knexObj.connectionIntervalId) clearInterval(knexObj.connectionIntervalId);
            if (knexObj.instance) {
                try { knexObj.instance.destroy().catch(() => {}); } catch(e) {}
            }
            _cachedKnexInstances.splice(i, 1);
        }
    }
};

module.exports = (RED) => {
    function KnexNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;
        const connection = RED.nodes.getNode(config.connection);

        if (!connection) {
            node.status({ fill: "red", shape: "ring", text: "must choose a config" });
            return;
        }

        const knexConfig = connection.config;
        // console.log('==================knexConfig', knexConfig);
        let knexObj;

        node.on('input', async (msg, send, done) => {
            try {
                if (!knexObj) knexObj = await findOrCreateKnexInstance(knexConfig, node);

                // 使用健康状态判断
                if (!knexObj.healthy) {
                    node.status({ fill: "red", shape: "ring", text: "disconnected" });
                    const err = knexObj.lastError || new Error('Unknown DB error');
                    node.error(
                        `[DB Unreachable] Node: ${node.name || 'unknown'}, Client: ${knexObj.instance?.client?.config?.client || 'unknown'} , Error: ${err.message}`,
                        msg
                    );
                    return done && done();
                }

                const outputKey = config.output && config.output.trim() !== '' ? config.output : 'qdb';
                msg[outputKey] = knexObj.instance;

                send(msg);
                done && done();
            } catch (err) {
                node.error(err.message || err, msg);
                node.status({ fill: "red", shape: "ring", text: "error" });
                done && done(err);
            }
        });

        node.on('close', () => {
            node.status({});
            dropRelatedInstances(node);
        });
    }

    RED.nodes.registerType('qdb', KnexNode);
};
