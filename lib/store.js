const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(process.cwd(), 'data.json');
const REDIS_KEY = 'banco_jc_master_state_v1';

const DEFAULT_STATE = () => ({
  adminBalance: 0,
  users: {},
  transfers: [],
  updatedAt: Date.now(),
});

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    return { url: url.replace(/\/$/, ''), token };
  }
  return null;
}

function normalizeState(parsed) {
  if (!parsed || typeof parsed !== 'object') return DEFAULT_STATE();
  return {
    adminBalance: Number(parsed.adminBalance) || 0,
    users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
    transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
    updatedAt: Number(parsed.updatedAt) || Date.now(),
  };
}

async function redisCommand(config, command) {
  const res = await fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) {
    throw new Error(`Erro no Redis (${res.status})`);
  }
  const data = await res.json();
  if (data.error) {
    throw new Error(data.error);
  }
  return data.result;
}

// In-memory fallback if running on Vercel without Redis configured yet
let memoryState = null;

async function loadState() {
  const redis = getRedisConfig();
  if (redis) {
    const raw = await redisCommand(redis, ['GET', REDIS_KEY]);
    if (!raw) return DEFAULT_STATE();
    try {
      return normalizeState(typeof raw === 'string' ? JSON.parse(raw) : raw);
    } catch {
      return DEFAULT_STATE();
    }
  }

  // Local filesystem fallback
  if (!process.env.VERCEL) {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        return normalizeState(JSON.parse(raw));
      }
    } catch (err) {
      console.error('Erro ao ler data.json:', err.message);
    }
    return DEFAULT_STATE();
  }

  // Vercel without Redis (ephemeral fallback)
  if (!memoryState) memoryState = DEFAULT_STATE();
  return memoryState;
}

async function saveState(state) {
  state.updatedAt = Date.now();
  const redis = getRedisConfig();
  if (redis) {
    await redisCommand(redis, ['SET', REDIS_KEY, JSON.stringify(state)]);
    return;
  }

  if (!process.env.VERCEL) {
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
    } catch (err) {
      console.error('Erro ao salvar data.json:', err.message);
    }
    return;
  }

  memoryState = state;
}

module.exports = {
  loadState,
  saveState,
  hasRedis: () => Boolean(getRedisConfig()),
};
