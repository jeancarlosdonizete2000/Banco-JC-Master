// Banco JC Master - Client App
const state = {
  mode: 'login', // 'login' | 'user' | 'admin'
  userKey: null,
  userName: null,
  lastUserBalance: null,
  lastAdminBalance: null,
  hideUserBalance: false,
  hideAdminBalance: false,
  adminToken: null,
  lastTransferId: null,
  pollTimer: null,
};

// Track active number-rolling animations per element
const balanceAnimFrames = new WeakMap();

// Format currency in BRL (R$ 15.000,00)
function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

// Smoothly animate balance moving unit-by-unit until target value
function animateBalance(el, fromValue, toValue) {
  const prevFrame = balanceAnimFrames.get(el);
  if (prevFrame) {
    cancelAnimationFrame(prevFrame);
  }

  const startVal = Number(fromValue);
  const endVal = Number(toValue);

  if (!Number.isFinite(startVal) || startVal === endVal) {
    el.textContent = formatBRL(endVal);
    return;
  }

  const diff = endVal - startVal;
  const absDiff = Math.abs(diff);

  // Duration scales nicely: small changes tick visibly 1 by 1, larger jumps roll smoothly
  const duration = Math.min(1400, Math.max(450, absDiff * 12));
  const startTime = performance.now();

  el.classList.add('rolling');

  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    // Ease-out cubic so it slows down dramatically on the final units (1 by 1!)
    const eased = 1 - Math.pow(1 - progress, 3);

    // Step in whole units (1 by 1) when integers, or cents when decimals exist
    const hasCents = !Number.isInteger(endVal) || !Number.isInteger(startVal);
    let current;
    if (hasCents) {
      current = Math.round((startVal + diff * eased) * 100) / 100;
    } else {
      current = Math.round(startVal + diff * eased);
    }

    el.textContent = formatBRL(current);

    if (progress < 1) {
      const id = requestAnimationFrame(step);
      balanceAnimFrames.set(el, id);
    } else {
      el.textContent = formatBRL(endVal);
      el.classList.remove('rolling');
      balanceAnimFrames.delete(el);
    }
  }

  const id = requestAnimationFrame(step);
  balanceAnimFrames.set(el, id);
}

// Fullscreen green checkmark -> morphs into floating popup -> fades out
let overlayTimers = [];
function playTransferSuccessAnimation(amount) {
  const overlay = document.getElementById('transfer-overlay');
  const amountEl = document.getElementById('transfer-overlay-amount');

  overlayTimers.forEach(clearTimeout);
  overlayTimers = [];

  amountEl.textContent = formatBRL(amount);

  // Reset classes & restart SVG stroke animation
  overlay.className = 'transfer-overlay';
  void overlay.offsetWidth;

  // Phase 1: Fullscreen green checkmark
  overlay.classList.add('phase-fullscreen');

  // Phase 2: Morph into top popup
  overlayTimers.push(
    setTimeout(() => {
      overlay.classList.remove('phase-fullscreen');
      overlay.classList.add('phase-popup');
    }, 1050)
  );

  // Phase 3: Fade & slide out
  overlayTimers.push(
    setTimeout(() => {
      overlay.classList.remove('phase-popup');
      overlay.classList.add('phase-exit');
    }, 2800)
  );

  // Hide completely
  overlayTimers.push(
    setTimeout(() => {
      overlay.className = 'transfer-overlay hidden';
    }, 3300)
  );
}

// Parse Brazilian or standard decimal string into number
function parseAmount(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/R\$/gi, '');

  if (!cleaned) return NaN;

  if (cleaned.includes('.') && cleaned.includes(',')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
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

function updateHeaderOnScroll() {
  const scrolled = window.scrollY > 8;
  document.querySelectorAll('.top-bar').forEach((bar) => {
    bar.classList.toggle('is-scrolled', scrolled);
  });
}

let screenTransitionTimer = null;

function showScreen(screenName, { animateFrom = null } = {}) {
  clearTimeout(screenTransitionTimer);

  const screens = {
    login: document.getElementById('screen-login'),
    user: document.getElementById('screen-user'),
    admin: document.getElementById('screen-admin'),
  };

  Object.values(screens).forEach((el) => {
    el.classList.remove('screen-exit-left', 'screen-enter-right');
  });

  const reduceMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (animateFrom && animateFrom !== screenName && screens[animateFrom] && !reduceMotion) {
    const fromEl = screens[animateFrom];
    const toEl = screens[screenName];

    state.mode = screenName;
    fromEl.classList.remove('hidden', 'login-intro');
    toEl.classList.remove('hidden');

    Object.entries(screens).forEach(([name, el]) => {
      if (name !== animateFrom && name !== screenName) {
        el.classList.add('hidden');
      }
    });

    fromEl.classList.add('screen-exit-left');
    toEl.classList.add('screen-enter-right');
    window.scrollTo(0, 0);
    updateHeaderOnScroll();

    screenTransitionTimer = setTimeout(() => {
      fromEl.classList.add('hidden');
      fromEl.classList.remove('screen-exit-left');
      toEl.classList.remove('screen-enter-right');
      document.body.classList.toggle('mode-login', screenName === 'login');
      updateHeaderOnScroll();
    }, 480);
    return;
  }

  state.mode = screenName;
  document.body.classList.toggle('mode-login', screenName === 'login');
  screens.login.classList.toggle('hidden', screenName !== 'login');
  screens.user.classList.toggle('hidden', screenName !== 'user');
  screens.admin.classList.toggle('hidden', screenName !== 'admin');
  window.scrollTo(0, 0);
  updateHeaderOnScroll();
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

const MASKED_BALANCE = 'R$ ••••••';

function applyBalanceVisibility(el, btn, isHidden, value) {
  if (!el || !btn) return;
  const prevFrame = balanceAnimFrames.get(el);
  if (isHidden && prevFrame) {
    cancelAnimationFrame(prevFrame);
    balanceAnimFrames.delete(el);
    el.classList.remove('rolling');
  }

  btn.classList.toggle('is-hidden', isHidden);
  btn.setAttribute('aria-pressed', String(isHidden));
  const label = isHidden ? 'Mostrar saldo' : 'Ocultar saldo';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  el.classList.toggle('is-masked', isHidden);

  if (isHidden) {
    el.textContent = MASKED_BALANCE;
  } else if (value !== null && value !== undefined) {
    el.textContent = formatBRL(value);
  }
}

// --- User View ---
async function refreshUser({ fromPoll = false } = {}) {
  if (!state.userKey) return;
  try {
    const { user, transfers } = await apiFetch(`/api/user/${encodeURIComponent(state.userKey)}`);
    state.userName = user.name;
    document.getElementById('user-greeting').textContent = `Olá, ${user.name}`;
    const balanceEl = document.getElementById('user-balance');

    if (fromPoll && state.lastUserBalance !== null && user.balance > state.lastUserBalance) {
      const diff = user.balance - state.lastUserBalance;
      showToast(`Você recebeu ${formatBRL(diff)} do Admin!`, 'success');
    }

    const prevBal = state.lastUserBalance;
    state.lastUserBalance = user.balance;

    if (state.hideUserBalance) {
      balanceEl.textContent = MASKED_BALANCE;
      balanceEl.classList.add('is-masked');
    } else if (prevBal === null) {
      balanceEl.textContent = formatBRL(user.balance);
    } else if (prevBal !== user.balance) {
      animateBalance(balanceEl, prevBal, user.balance);
    }

    renderUserTransfers(transfers || []);
  } catch (err) {
    console.error(err);
  }
}

function renderUserTransfers(transfers) {
  const container = document.getElementById('user-transfers-list');
  if (!container) return;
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
    nameEl.textContent = 'Banco JC Master (Admin)';

    const timeEl = document.createElement('div');
    timeEl.className = 'transfer-item-time';
    timeEl.textContent = `Enviada às ${formatTime(t.createdAt)}`;

    left.appendChild(nameEl);
    left.appendChild(timeEl);

    const amountEl = document.createElement('div');
    amountEl.className = 'transfer-item-amount outgoing';
    amountEl.textContent = `- ${formatBRL(t.amount)}`;

    row.appendChild(left);
    row.appendChild(amountEl);
    container.appendChild(row);
  }
}

// --- Admin View ---
async function refreshAdmin({ fromPoll = false } = {}) {
  if (!state.adminToken) return;
  try {
    const data = await apiFetch('/api/admin/state');

    const adminBalEl = document.getElementById('admin-balance');
    const prevAdminBal = state.lastAdminBalance;
    state.lastAdminBalance = data.adminBalance;

    if (state.hideAdminBalance) {
      adminBalEl.textContent = MASKED_BALANCE;
      adminBalEl.classList.add('is-masked');
    } else if (prevAdminBal === null) {
      adminBalEl.textContent = formatBRL(data.adminBalance);
    } else if (prevAdminBal !== data.adminBalance) {
      animateBalance(adminBalEl, prevAdminBal, data.adminBalance);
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

  // Remove empty state message if present
  const emptyEl = container.querySelector('.empty-state');
  if (emptyEl) emptyEl.remove();

  // Keep existing cards in DOM so focused inputs / mobile keyboard never close
  const existingCards = new Map();
  container.querySelectorAll('.participant-item').forEach((card) => {
    existingCards.set(card.dataset.userKey, card);
  });

  const activeKeys = new Set();

  for (const u of users) {
    activeKeys.add(u.key);
    const existing = existingCards.get(u.key);

    if (existing) {
      const nameEl = existing.querySelector('.participant-name');
      const balEl = existing.querySelector('.participant-balance');
      if (nameEl) nameEl.textContent = u.name;
      if (balEl) {
        const prevBal = Number(existing.dataset.balance);
        if (Number.isFinite(prevBal) && prevBal !== u.balance) {
          animateBalance(balEl, prevBal, u.balance);
        } else {
          balEl.textContent = formatBRL(u.balance);
        }
      }
      existing.dataset.balance = String(u.balance);
      continue;
    }

    const card = document.createElement('div');
    card.className = 'participant-item';
    card.dataset.userKey = u.key;
    card.dataset.balance = String(u.balance);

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

    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'btn-add-small';
    btn.innerHTML = '<span>+ Saldo</span>';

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

  // Remove cards for users no longer in the list
  for (const [key, card] of existingCards.entries()) {
    if (!activeKeys.has(key)) {
      card.remove();
    }
  }
}

function logout() {
  state.userKey = null;
  state.userName = null;
  state.lastUserBalance = null;
  state.lastAdminBalance = null;
  state.hideUserBalance = false;
  state.hideAdminBalance = false;
  state.adminToken = null;
  state.lastTransferId = null;
  applyBalanceVisibility(
    document.getElementById('user-balance'),
    document.getElementById('btn-toggle-user-balance'),
    false,
    null
  );
  applyBalanceVisibility(
    document.getElementById('admin-balance'),
    document.getElementById('btn-toggle-admin-balance'),
    false,
    null
  );
  sessionStorage.removeItem('jc_user_key');
  sessionStorage.removeItem('jc_admin_token');
  document.getElementById('screen-login').classList.remove('login-intro');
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
    const btn = formUser.querySelector('button[type="submit"]');
    errorEl.classList.add('hidden');
    btn.disabled = true;
    btn.classList.add('is-filled');

    try {
      const [{ user }] = await Promise.all([
        apiFetch('/api/login', {
          method: 'POST',
          body: JSON.stringify({ name: input.value }),
        }),
        new Promise((r) => setTimeout(r, 480)),
      ]);
      state.userKey = user.key;
      state.userName = user.name;
      state.lastUserBalance = null;
      sessionStorage.setItem('jc_user_key', user.key);
      input.value = '';
      showScreen('user', { animateFrom: 'login' });
      await refreshUser();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-filled');
    }
  });

  // Admin login submit
  formAdmin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('input-admin-password');
    const errorEl = document.getElementById('admin-login-error');
    const btn = formAdmin.querySelector('button[type="submit"]');
    errorEl.classList.add('hidden');
    btn.disabled = true;
    btn.classList.add('is-filled');

    try {
      const [{ token }] = await Promise.all([
        apiFetch('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({ password: input.value }),
        }),
        new Promise((r) => setTimeout(r, 480)),
      ]);
      state.adminToken = token;
      state.lastAdminBalance = null;
      sessionStorage.setItem('jc_admin_token', token);
      input.value = '';
      showScreen('admin', { animateFrom: 'login' });
      await refreshAdmin();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-filled');
    }
  });

  // Quick amount chips: center-to-edges fill, subtle vibration, and 1-by-1 rolling input
  let transferInputAnimFrame = null;
  let transferInputTarget = null;

  function animateTransferInput(input, fromVal, toVal) {
    if (transferInputAnimFrame) {
      cancelAnimationFrame(transferInputAnimFrame);
    }

    const diff = toVal - fromVal;
    const absDiff = Math.abs(diff);
    const duration = Math.min(900, Math.max(320, absDiff * 0.8));
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(fromVal + diff * eased);
      input.value = current.toFixed(2).replace('.', ',');

      if (progress < 1) {
        transferInputAnimFrame = requestAnimationFrame(step);
      } else {
        input.value = toVal.toFixed(2).replace('.', ',');
        transferInputAnimFrame = null;
        transferInputTarget = null;
      }
    }

    transferInputAnimFrame = requestAnimationFrame(step);
  }

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      // Center-to-edges fill + vibration animation
      chip.classList.remove('chip-flash', 'chip-vibrate');
      void chip.offsetWidth;
      chip.classList.add('chip-flash', 'chip-vibrate');
      if (navigator.vibrate) {
        navigator.vibrate(15);
      }
      setTimeout(() => chip.classList.remove('chip-flash', 'chip-vibrate'), 320);

      const input = document.getElementById('input-transfer-amount');
      if (chip.dataset.clear) {
        if (transferInputAnimFrame) {
          cancelAnimationFrame(transferInputAnimFrame);
          transferInputAnimFrame = null;
        }
        transferInputTarget = null;
        input.value = '';
        return;
      }

      const addVal = Number(chip.dataset.add || 0);
      const parsedCurrent = parseAmount(input.value);
      const baseFrom =
        Number.isFinite(parsedCurrent) && parsedCurrent > 0 ? parsedCurrent : 0;
      const nextTarget =
        (transferInputTarget !== null ? transferInputTarget : baseFrom) + addVal;

      transferInputTarget = nextTarget;
      animateTransferInput(input, baseFrom, nextTarget);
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
    btn.classList.add('is-filled');
    try {
      await apiFetch('/api/transfer', {
        method: 'POST',
        body: JSON.stringify({ fromKey: state.userKey, amount }),
      });
      input.value = '';
      playTransferSuccessAnimation(amount);
      await refreshUser();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      setTimeout(() => btn.classList.remove('is-filled'), 350);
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

  // Balance visibility toggle (eye icon)
  const btnToggleUserBal = document.getElementById('btn-toggle-user-balance');
  const btnToggleAdminBal = document.getElementById('btn-toggle-admin-balance');

  btnToggleUserBal.addEventListener('click', () => {
    state.hideUserBalance = !state.hideUserBalance;
    applyBalanceVisibility(
      document.getElementById('user-balance'),
      btnToggleUserBal,
      state.hideUserBalance,
      state.lastUserBalance
    );
  });

  btnToggleAdminBal.addEventListener('click', () => {
    state.hideAdminBalance = !state.hideAdminBalance;
    applyBalanceVisibility(
      document.getElementById('admin-balance'),
      btnToggleAdminBal,
      state.hideAdminBalance,
      state.lastAdminBalance
    );
  });

  // Logout buttons
  document.getElementById('btn-user-logout').addEventListener('click', logout);
  document.getElementById('btn-admin-logout').addEventListener('click', logout);

  // Sticky header scroll color transition
  window.addEventListener('scroll', updateHeaderOnScroll, { passive: true });
  updateHeaderOnScroll();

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
