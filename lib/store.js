const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const DATA_FILE = path.join(process.cwd(), 'data.json');
const DB_NAME = process.env.MONGODB_DB || 'banco_jc_master';
const COLLECTION_NAME = 'bank_state';
const DOC_ID = 'main';

const DEFAULT_STATE = () => ({
  adminBalance: 0,
  users: {},
  transfers: [],
  updatedAt: Date.now(),
});

function normalizeState(parsed) {
  if (!parsed || typeof parsed !== 'object') return DEFAULT_STATE();
  return {
    adminBalance: Number(parsed.adminBalance) || 0,
    users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
    transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
    updatedAt: Number(parsed.updatedAt) || Date.now(),
  };
}

// Reuse MongoClient across Vercel Serverless invocations
async function getCollection() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;

  if (!globalThis._mongoClientPromise) {
    const client = new MongoClient(uri);
    globalThis._mongoClientPromise = client.connect();
  }

  const client = await globalThis._mongoClientPromise;
  return client.db(DB_NAME).collection(COLLECTION_NAME);
}

// In-memory fallback if running on Vercel without MONGODB_URI configured yet
let memoryState = null;

async function loadState() {
  const collection = await getCollection();
  if (collection) {
    const doc = await collection.findOne({ _id: DOC_ID });
    if (!doc) return DEFAULT_STATE();
    return normalizeState(doc);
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

  if (!memoryState) memoryState = DEFAULT_STATE();
  return memoryState;
}

async function saveState(state) {
  state.updatedAt = Date.now();
  const collection = await getCollection();
  if (collection) {
    await collection.updateOne(
      { _id: DOC_ID },
      {
        $set: {
          adminBalance: state.adminBalance,
          users: state.users,
          transfers: state.transfers,
          updatedAt: state.updatedAt,
        },
      },
      { upsert: true }
    );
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
  hasMongo: () => Boolean(process.env.MONGODB_URI),
};
