// Banco JC Master - Client App
const state = {
  mode: 'login', // 'login' | 'user' | 'admin'
  userKey: null,
  userName: null,
  lastUserBalance: null,
  adminToken: null,
  lastTransferId: null,
  pollTimer: null,
};

// Format currency in BRL (R$ 15.000,00)
function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

// Parse Brazilian or standard decimal string into number
function parseAmount(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/R\$/gi, '');

  if (!cleaned) return NaN;

  // If has both dot and comma (e.g. 1.500,50), remove dots and replace comma with dot
  if (cleaned.includes('.') && cleaned.includes(',')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  // If only comma (e.g. 500,50), replace comma with dot
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(',', '.'));
  }
  return Number(cleaned);
}

function formatTime(isoString) {
  try {
    return new Date(isoString).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

let toastTimer = null;
function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className = `toast toast-${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3200);
}

function pulseElement(el) {
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
  setTimeout(() => el.classList.remove('pulse'), 250);
}

function showScreen(screenName) {
  state.mode = screenName;
  document.getElementById('screen-login').classList.toggle('hidden', screenName !== 'login');
  document.getElementById('screen-user').classList.toggle('hidden', screenName !== 'user');
  document.getElementById('screen-admin').classList.toggle('hidden', screenName !== 'admin');
}

// --- API Helpers ---
async function apiFetch(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (state.adminToken) {
    headers['x-admin-token'] = state.adminToken;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Erro na requisição.');
  }
  return data;
}

// --- Real-time Auto-Update (Polling compatível com Vercel Serverless) ---
function startRealtimePolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
  }

  const poll = async () => {
    if (document.hidden) return;
    if (state.mode === 'user' && state.userKey) {
      await refreshUser({ fromPoll: true });
    } else if (state.mode === 'admin' && state.adminToken) {
      await refreshAdmin({ fromPoll: true });
    }
  };

  state.pollTimer = setInterval(poll, 2000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      poll();
    }
  });
}

// --- User View ---
async function refreshUser({ fromPoll = false } = {}) {
  if (!state.userKey) return;
  try {
    const { user } = await apiFetch(`/api/user/${encodeURIComponent(state.userKey)}`);
    state.userName = user.name;
    document.getElementById('user-greeting').textContent = `Olá, ${user.name}`;
    const balanceEl = document.getElementById('user-balance');
    const newText = formatBRL(user.balance);

    if (fromPoll && state.lastUserBalance !== null && user.balance > state.lastUserBalance) {
      const diff = user.balance - state.lastUserBalance;
      showToast(`Você recebeu ${formatBRL(diff)} do Admin!`, 'success');
    }

    state.lastUserBalance = user.balance;
    if (balanceEl.textContent !== newText) {
      balanceEl.textContent = newText;
      pulseElement(balanceEl);
    }
  } catch (err) {
    console.error(err);
  }
}

// --- Admin View ---
async function refreshAdmin({ fromPoll = false } = {}) {
  if (!state.adminToken) return;
  try {
    const data = await apiFetch('/api/admin/state');

    const adminBalEl = document.getElementById('admin-balance');
    const newBalText = formatBRL(data.adminBalance);
    if (adminBalEl.textContent !== newBalText) {
      adminBalEl.textContent = newBalText;
      pulseElement(adminBalEl);
    }

    const newestTransfer = data.transfers && data.transfers[0];
    if (
      fromPoll &&
      newestTransfer &&
      state.lastTransferId !== null &&
      newestTransfer.id !== state.lastTransferId
    ) {
      showToast(
        `${newestTransfer.fromName} transferiu ${formatBRL(newestTransfer.amount)}!`,
        'success'
      );
    }
    state.lastTransferId = newestTransfer ? newestTransfer.id : '';

    document.getElementById('participants-count').textContent = data.users.length;
    renderTransfers(data.transfers);
    renderParticipants(data.users);
  } catch (err) {
    if (err.message.includes('Não autorizado')) {
      logout();
    }
  }
}

function renderTransfers(transfers) {
  const container = document.getElementById('transfers-list');
  if (!transfers || transfers.length === 0) {
    container.innerHTML = '<p class="empty-state">Nenhuma transferência realizada ainda.</p>';
    return;
  }

  container.innerHTML = '';
  for (const t of transfers) {
    const row = document.createElement('div');
    row.className = 'transfer-item';

    const left = document.createElement('div');
    const nameEl = document.createElement('div');
    nameEl.className = 'transfer-item-name';
    nameEl.textContent = t.fromName;

    const timeEl = document.createElement('div');
    timeEl.className = 'transfer-item-time';
    timeEl.textContent = `Pagamento recebido às ${formatTime(t.createdAt)}`;

    left.appendChild(nameEl);
    left.appendChild(timeEl);

    const amountEl = document.createElement('div');
    amountEl.className = 'transfer-item-amount';
    amountEl.textContent = `+ ${formatBRL(t.amount)}`;

    row.appendChild(left);
    row.appendChild(amountEl);
    container.appendChild(row);
  }
}

function renderParticipants(users) {
  const container = document.getElementById('participants-list');
  if (!users || users.length === 0) {
    container.innerHTML = '<p class="empty-state">Nenhum participante entrou ainda.</p>';
    return;
  }

  // Preserve any typed values in inputs so real-time updates don't wipe what admin is typing
  const draftValues = {};
  container.querySelectorAll('.add-balance-input').forEach((input) => {
    if (input.value) {
      draftValues[input.dataset.userKey] = input.value;
    }
  });

  container.innerHTML = '';
  for (const u of users) {
    const card = document.createElement('div');
    card.className = 'participant-item';

    const header = document.createElement('div');
    header.className = 'participant-header';

    const nameEl = document.createElement('div');
    nameEl.className = 'participant-name';
    nameEl.textContent = u.name;

    const balEl = document.createElement('div');
    balEl.className = 'participant-balance';
    balEl.textContent = formatBRL(u.balance);

    header.appendChild(nameEl);
    header.appendChild(balEl);

    const form = document.createElement('form');
    form.className = 'add-balance-form';

    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.className = 'add-balance-input';
    input.placeholder = 'Adicionar R$';
    input.dataset.userKey = u.key;
    if (draftValues[u.key]) {
      input.value = draftValues[u.key];
    }

    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'btn-add-small';
    btn.textContent = '+ Saldo';

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const amount = parseAmount(input.value);
      if (!Number.isFinite(amount) || amount <= 0) {
        showToast('Digite um valor válido para adicionar.', 'error');
        return;
      }
      btn.disabled = true;
      try {
        await apiFetch('/api/admin/add-balance', {
          method: 'POST',
          body: JSON.stringify({ userKey: u.key, amount }),
        });
        input.value = '';
        showToast(`${formatBRL(amount)} adicionado para ${u.name}!`, 'success');
        await refreshAdmin();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    form.appendChild(input);
    form.appendChild(btn);

    card.appendChild(header);
    card.appendChild(form);
    container.appendChild(card);
  }
}

function logout() {
  state.userKey = null;
  state.userName = null;
  state.lastUserBalance = null;
  state.adminToken = null;
  state.lastTransferId = null;
  sessionStorage.removeItem('jc_user_key');
  sessionStorage.removeItem('jc_admin_token');
  showScreen('login');
}

// --- Event Listeners ---
document.addEventListener('DOMContentLoaded', async () => {
  // Login tabs
  const tabUser = document.getElementById('tab-user');
  const tabAdmin = document.getElementById('tab-admin');
  const formUser = document.getElementById('form-user-login');
  const formAdmin = document.getElementById('form-admin-login');

  tabUser.addEventListener('click', () => {
    tabUser.classList.add('active');
    tabAdmin.classList.remove('active');
    tabUser.setAttribute('aria-selected', 'true');
    tabAdmin.setAttribute('aria-selected', 'false');
    formUser.classList.remove('hidden');
    formAdmin.classList.add('hidden');
    document.getElementById('input-user-name').focus();
  });

  tabAdmin.addEventListener('click', () => {
    tabAdmin.classList.add('active');
    tabUser.classList.remove('active');
    tabAdmin.setAttribute('aria-selected', 'true');
    tabUser.setAttribute('aria-selected', 'false');
    formAdmin.classList.remove('hidden');
    formUser.classList.add('hidden');
    document.getElementById('input-admin-password').focus();
  });

  // User login submit (Enter or button)
  formUser.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('input-user-name');
    const errorEl = document.getElementById('user-login-error');
    errorEl.classList.add('hidden');

    try {
      const { user } = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ name: input.value }),
      });
      state.userKey = user.key;
      state.userName = user.name;
      sessionStorage.setItem('jc_user_key', user.key);
      input.value = '';
      showScreen('user');
      await refreshUser();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    }
  });

  // Admin login submit
  formAdmin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('input-admin-password');
    const errorEl = document.getElementById('admin-login-error');
    errorEl.classList.add('hidden');

    try {
      const { token } = await apiFetch('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ password: input.value }),
      });
      state.adminToken = token;
      sessionStorage.setItem('jc_admin_token', token);
      input.value = '';
      showScreen('admin');
      await refreshAdmin();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    }
  });

  // Quick amount chips
  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const input = document.getElementById('input-transfer-amount');
      if (chip.dataset.clear) {
        input.value = '';
        return;
      }
      const addVal = Number(chip.dataset.add || 0);
      const current = parseAmount(input.value);
      const next = (Number.isFinite(current) && current > 0 ? current : 0) + addVal;
      input.value = next.toFixed(2).replace('.', ',');
    });
  });

  // Transfer submit
  document.getElementById('form-transfer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('input-transfer-amount');
    const errorEl = document.getElementById('transfer-error');
    const btn = document.getElementById('btn-transfer-submit');
    errorEl.classList.add('hidden');

    const amount = parseAmount(input.value);
    if (!Number.isFinite(amount) || amount <= 0) {
      errorEl.textContent = 'Informe um valor válido maior que zero.';
      errorEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    try {
      await apiFetch('/api/transfer', {
        method: 'POST',
        body: JSON.stringify({ fromKey: state.userKey, amount }),
      });
      input.value = '';
      showToast(`Transferência de ${formatBRL(amount)} realizada!`, 'success');
      await refreshUser();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  // Admin sub-tabs
  const adminTabTransfers = document.getElementById('admin-tab-transfers');
  const adminTabUsers = document.getElementById('admin-tab-users');
  const panelTransfers = document.getElementById('admin-panel-transfers');
  const panelUsers = document.getElementById('admin-panel-users');

  adminTabTransfers.addEventListener('click', () => {
    adminTabTransfers.classList.add('active');
    adminTabUsers.classList.remove('active');
    panelTransfers.classList.remove('hidden');
    panelUsers.classList.add('hidden');
  });

  adminTabUsers.addEventListener('click', () => {
    adminTabUsers.classList.add('active');
    adminTabTransfers.classList.remove('active');
    panelUsers.classList.remove('hidden');
    panelTransfers.classList.add('hidden');
  });

  // Logout buttons
  document.getElementById('btn-user-logout').addEventListener('click', logout);
  document.getElementById('btn-admin-logout').addEventListener('click', logout);

  // Start real-time auto-update polling
  startRealtimePolling();

  // Restore session if reloaded
  const savedAdmin = sessionStorage.getItem('jc_admin_token');
  const savedUser = sessionStorage.getItem('jc_user_key');
  if (savedAdmin) {
    state.adminToken = savedAdmin;
    showScreen('admin');
    await refreshAdmin();
  } else if (savedUser) {
    state.userKey = savedUser;
    showScreen('user');
    await refreshUser();
  } else {
    showScreen('login');
  }
});
