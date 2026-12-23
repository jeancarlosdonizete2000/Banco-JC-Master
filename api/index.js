const crypto = require('crypto');
const { loadState, saveState } = require('../lib/store');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const INITIAL_BALANCE = 15000;

function normalizeKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

// Stateless HMAC token so any serverless instance can validate admin auth
function createAdminToken() {
  const payload = 'banco-jc-master-admin';
  const sig = crypto
    .createHmac('sha256', ADMIN_PASSWORD)
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

function isAdminAuthorized(req) {
  const token = req.headers['x-admin-token'];
  if (!token || typeof token !== 'string') return false;
  const expected = createAdminToken();
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        reject(new Error('Payload muito grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const rewrittenPath = url.searchParams.get('path');
  const pathname = rewrittenPath
    ? `/api/${rewrittenPath.replace(/^\/+/, '')}`
    : url.pathname;

  try {
    // User login (creates account with R$ 15.000,00 if new)
    if (req.method === 'POST' && pathname === '/api/login') {
      const { name } = await readBody(req);
      const cleanName = String(name || '').trim();
      if (!cleanName || cleanName.length < 2) {
        return sendJson(res, 400, { error: 'Digite um nome com pelo menos 2 caracteres.' });
      }
      if (cleanName.length > 40) {
        return sendJson(res, 400, { error: 'O nome deve ter no máximo 40 caracteres.' });
      }

      const state = await loadState();
      const key = normalizeKey(cleanName);
      let isNew = false;

      if (!state.users[key]) {
        state.users[key] = {
          key,
          name: cleanName,
          balance: INITIAL_BALANCE,
          createdAt: new Date().toISOString(),
        };
        isNew = true;
        await saveState(state);
      }

      return sendJson(res, 200, { user: state.users[key], isNew });
    }

    // Get user state
    if (req.method === 'GET' && pathname.startsWith('/api/user/')) {
      const key = decodeURIComponent(pathname.slice('/api/user/'.length));
      const state = await loadState();
      const user = state.users[key];
      if (!user) {
        return sendJson(res, 404, { error: 'Usuário não encontrado.' });
      }
      return sendJson(res, 200, { user, updatedAt: state.updatedAt });
    }

    // Make transfer from user to Admin
    if (req.method === 'POST' && pathname === '/api/transfer') {
      const { fromKey, amount } = await readBody(req);
      const state = await loadState();
      const user = state.users[fromKey];
      if (!user) {
        return sendJson(res, 404, { error: 'Usuário não encontrado.' });
      }

      const numericAmount = Math.round(Number(amount) * 100) / 100;
      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        return sendJson(res, 400, { error: 'Informe um valor válido maior que zero.' });
      }

      if (numericAmount > user.balance) {
        return sendJson(res, 400, { error: 'Saldo insuficiente para realizar a transferência.' });
      }

      user.balance = Math.round((user.balance - numericAmount) * 100) / 100;
      state.adminBalance = Math.round((state.adminBalance + numericAmount) * 100) / 100;

      const transfer = {
        id: crypto.randomUUID(),
        fromKey: user.key,
        fromName: user.name,
        amount: numericAmount,
        createdAt: new Date().toISOString(),
      };

      state.transfers.unshift(transfer);
      await saveState(state);

      return sendJson(res, 200, { user, transfer });
    }

    // Admin login
    if (req.method === 'POST' && pathname === '/api/admin/login') {
      const { password } = await readBody(req);
      if (String(password || '') !== ADMIN_PASSWORD) {
        return sendJson(res, 401, { error: 'Senha incorreta.' });
      }
      return sendJson(res, 200, { token: createAdminToken() });
    }

    // Admin state (balance, participants, transfers)
    if (req.method === 'GET' && pathname === '/api/admin/state') {
      if (!isAdminAuthorized(req)) {
        return sendJson(res, 401, { error: 'Não autorizado.' });
      }
      const state = await loadState();
      const usersList = Object.values(state.users).sort((a, b) =>
        a.name.localeCompare(b.name, 'pt-BR')
      );
      return sendJson(res, 200, {
        adminBalance: state.adminBalance,
        users: usersList,
        transfers: state.transfers,
        updatedAt: state.updatedAt,
      });
    }

    // Admin add balance to a participant
    if (req.method === 'POST' && pathname === '/api/admin/add-balance') {
      if (!isAdminAuthorized(req)) {
        return sendJson(res, 401, { error: 'Não autorizado.' });
      }
      const { userKey, amount } = await readBody(req);
      const state = await loadState();
      const user = state.users[userKey];
      if (!user) {
        return sendJson(res, 404, { error: 'Participante não encontrado.' });
      }

      const numericAmount = Math.round(Number(amount) * 100) / 100;
      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        return sendJson(res, 400, { error: 'Informe um valor válido maior que zero.' });
      }

      user.balance = Math.round((user.balance + numericAmount) * 100) / 100;
      await saveState(state);

      return sendJson(res, 200, { user });
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    console.error('Erro na API:', err);
    return sendJson(res, 500, { error: err.message || 'Erro interno no servidor.' });
  }
};
