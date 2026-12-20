// MOCKED — in-memory / localStorage Supabase shim active when VITE_SUPABASE_URL
// and VITE_SUPABASE_PUBLISHABLE_KEY are not configured. Data is stored locally in
// the browser so the app boots and runs without an external Supabase project.

const DB_STORAGE_KEY = 'founder-hub-local-db-v1';
const AUTH_STORAGE_KEY = 'founder-hub-local-auth-v1';

type Row = Record<string, unknown>;
type TableStore = Record<string, Row[]>;
type QueryResult<T = unknown> = { data: T; error: { message: string } | null };

interface LocalUser {
  id: string;
  email: string;
  app_metadata: { provider: string; providers: string[] };
  user_metadata: { full_name: string };
  aud: string;
  role: string;
  created_at: string;
}

interface LocalSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  token_type: string;
  user: LocalUser;
}

const TABLES = [
  'allowed_emails',
  'calendar_events',
  'chat_conversations',
  'chat_messages',
  'companies',
  'dictionary',
  'habit_completions',
  'habits',
  'kanban_items',
  'notes',
  'profiles',
  'tasks',
] as const;

const DEFAULT_USER_ID = 'local-founder';
const DEFAULT_USER_EMAIL = 'local@founderhub.local';

const generateId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const nowIso = () => new Date().toISOString();

const makeUser = (email = DEFAULT_USER_EMAIL, id = DEFAULT_USER_ID): LocalUser => ({
  id,
  email,
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'Founder' },
  aud: 'authenticated',
  role: 'authenticated',
  created_at: nowIso(),
});

const makeSession = (email = DEFAULT_USER_EMAIL, id = DEFAULT_USER_ID): LocalSession => {
  const user = makeUser(email, id);
  return {
    access_token: 'local-preview-token',
    refresh_token: 'local-preview-refresh-token',
    expires_in: 3600 * 24 * 365,
    expires_at: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
    token_type: 'bearer',
    user,
  };
};

let memoryDb: TableStore | null = null;
let memorySignedOut = false;
let memoryEmail = DEFAULT_USER_EMAIL;

const createSeedDb = (): TableStore => {
  const ts = nowIso();
  const db: TableStore = {};
  for (const t of TABLES) db[t] = [];
  db.profiles = [
    {
      id: DEFAULT_USER_ID,
      email: DEFAULT_USER_EMAIL,
      full_name: 'Founder',
      avatar_url: null,
      created_at: ts,
      updated_at: ts,
    },
  ];
  db.allowed_emails = [
    {
      id: generateId(),
      email: DEFAULT_USER_EMAIL,
      created_at: ts,
    },
  ];
  return db;
};

const readDb = (): TableStore => {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(DB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TableStore;
        for (const t of TABLES) {
          if (!Array.isArray(parsed[t])) parsed[t] = [];
        }
        return parsed;
      }
    } catch {
      // Fall through to memoryDb / seed
    }
  }
  if (!memoryDb) {
    memoryDb = createSeedDb();
    writeDb(memoryDb);
  }
  return memoryDb;
};

const writeDb = (db: TableStore) => {
  memoryDb = db;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
};

const readAuthState = (): { signedOut: boolean; email: string } => {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { signedOut?: unknown; email?: unknown };
        return {
          signedOut: Boolean(parsed?.signedOut),
          email: typeof parsed?.email === 'string' && parsed.email ? parsed.email : DEFAULT_USER_EMAIL,
        };
      }
    } catch {
      // Ignore
    }
  }
  return { signedOut: memorySignedOut, email: memoryEmail };
};

const writeAuthState = (state: { signedOut: boolean; email: string }) => {
  memorySignedOut = state.signedOut;
  memoryEmail = state.email;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore
    }
  }
};

const applyDefaults = (table: string, row: Row): Row => {
  const ts = nowIso();
  const base: Row = {
    id: row.id ?? generateId(),
    ...row,
  };
  if (table === 'companies') {
    return {
      website: '',
      icon: null,
      archived_at: null,
      sort_order: null,
      created_at: ts,
      updated_at: ts,
      ...base,
    };
  }
  if (table === 'habits') {
    return {
      color: null,
      created_at: ts,
      ...base,
    };
  }
  if (table === 'habit_completions') {
    return {
      created_at: ts,
      ...base,
    };
  }
  if (table === 'tasks') {
    return {
      completed: false,
      due_date: null,
      category: null,
      created_at: ts,
      updated_at: ts,
      ...base,
    };
  }
  if (table === 'kanban_items') {
    return {
      description: null,
      created_at: ts,
      updated_at: ts,
      ...base,
    };
  }
  if (table === 'notes' || table === 'dictionary') {
    return {
      created_at: ts,
      updated_at: ts,
      ...base,
    };
  }
  if (table === 'calendar_events') {
    return {
      company_id: null,
      description: null,
      end_time: null,
      color: 'blue',
      created_at: ts,
      updated_at: ts,
      ...base,
    };
  }
  if (table === 'chat_conversations') {
    return {
      company_id: null,
      title: 'New Chat',
      created_at: ts,
      updated_at: ts,
      ...base,
    };
  }
  if (table === 'chat_messages') {
    return {
      created_at: ts,
      ...base,
    };
  }
  return base;
};

type FilterFn = (row: Row) => boolean;
type OrderSpec = { column: string; ascending: boolean };

class LocalQueryBuilder {
  private table: string;
  private mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private payload: Row[] | Row | null = null;
  private filters: FilterFn[] = [];
  private orders: OrderSpec[] = [];
  private expectSingle = false;
  private expectMaybeSingle = false;

  constructor(table: string) {
    this.table = table;
  }

  select(_columns?: string) {
    // Keep insert/update/delete mode when chained after a mutation
    return this;
  }

  insert(values: Row | Row[]) {
    this.mode = 'insert';
    this.payload = Array.isArray(values) ? values : [values];
    return this;
  }

  update(values: Row) {
    this.mode = 'update';
    this.payload = values;
    return this;
  }

  delete() {
    this.mode = 'delete';
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  ilike(column: string, pattern: string) {
    const escaped = String(pattern)
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/%/g, '.*');
    const regex = new RegExp(`^${escaped}$`, 'i');
    this.filters.push((row) => regex.test(String(row[column] ?? '')));
    return this;
  }

  in(column: string, values: unknown[]) {
    const set = new Set(values);
    this.filters.push((row) => set.has(row[column]));
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }

  single() {
    this.expectSingle = true;
    return this;
  }

  maybeSingle() {
    this.expectMaybeSingle = true;
    return this;
  }

  private matches(row: Row) {
    return this.filters.every((fn) => fn(row));
  }

  private sortRows(rows: Row[]) {
    if (this.orders.length === 0) return rows;
    return [...rows].sort((a, b) => {
      for (const { column, ascending } of this.orders) {
        const av = a[column];
        const bv = b[column];
        if (av === bv) continue;
        if (av == null) return 1;
        if (bv == null) return -1;
        const cmp = String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
        if (typeof av === 'number' && typeof bv === 'number') {
          const numCmp = av < bv ? -1 : 1;
          return ascending ? numCmp : -numCmp;
        }
        if (cmp !== 0) return ascending ? cmp : -cmp;
      }
      return 0;
    });
  }

  private execute(): QueryResult {
    const db = readDb();
    if (!Array.isArray(db[this.table])) db[this.table] = [];
    const rows = db[this.table];
    let result: Row[] = [];

    if (this.mode === 'select') {
      result = this.sortRows(rows.filter((r) => this.matches(r)));
    } else if (this.mode === 'insert') {
      const items = Array.isArray(this.payload) ? this.payload : [];
      const inserted = items.map((item) => applyDefaults(this.table, item));
      rows.push(...inserted);
      writeDb(db);
      result = inserted;
    } else if (this.mode === 'update') {
      const patch: Row = { ...(this.payload && !Array.isArray(this.payload) ? this.payload : {}) };
      for (const key of Object.keys(patch)) {
        if (patch[key] === undefined) delete patch[key];
      }
      const ts = nowIso();
      for (let i = 0; i < rows.length; i++) {
        if (this.matches(rows[i])) {
          const updated: Row = {
            ...rows[i],
            ...patch,
            ...(Object.prototype.hasOwnProperty.call(rows[i], 'updated_at') ? { updated_at: ts } : {}),
          };
          rows[i] = updated;
          result.push(updated);
        }
      }
      writeDb(db);
    } else if (this.mode === 'delete') {
      const kept: Row[] = [];
      const removedIds: string[] = [];
      for (const row of rows) {
        if (this.matches(row)) {
          result.push(row);
          if (typeof row.id === 'string') removedIds.push(row.id);
        } else {
          kept.push(row);
        }
      }
      db[this.table] = kept;

      // Mirror DB cascades for commonly deleted parent entities
      if (this.table === 'habits' && removedIds.length > 0) {
        const idSet = new Set(removedIds);
        db.habit_completions = (db.habit_completions || []).filter(
          (c) => typeof c.habit_id !== 'string' || !idSet.has(c.habit_id)
        );
      } else if (this.table === 'chat_conversations' && removedIds.length > 0) {
        const idSet = new Set(removedIds);
        db.chat_messages = (db.chat_messages || []).filter(
          (m) => typeof m.conversation_id !== 'string' || !idSet.has(m.conversation_id)
        );
      }

      writeDb(db);
    }

    if (this.expectSingle) {
      if (result.length === 0) {
        return { data: null, error: { message: 'Row not found' } };
      }
      return { data: result[0], error: null };
    }
    if (this.expectMaybeSingle) {
      return { data: result[0] ?? null, error: null };
    }
    return { data: result, error: null };
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    try {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return Promise.resolve({ data: null, error: { message } }).then(onfulfilled, onrejected);
    }
  }
}

export function createLocalSupabaseClient() {
  const listeners = new Set<(event: string, session: LocalSession | null) => void>();

  const getCurrentSession = (): LocalSession | null => {
    const auth = readAuthState();
    return auth.signedOut ? null : makeSession(auth.email, DEFAULT_USER_ID);
  };

  const notify = (event: string, session: LocalSession | null) => {
    for (const cb of listeners) {
      try {
        cb(event, session);
      } catch (err) {
        console.error('Auth listener error:', err);
      }
    }
  };

  console.warn('[AI Studio] Supabase env vars not configured — using local browser storage fallback.');

  return {
    auth: {
      getSession: async () => ({
        data: { session: getCurrentSession() },
        error: null,
      }),
      getUser: async () => {
        const session = getCurrentSession();
        return {
          data: { user: session?.user ?? null },
          error: null,
        };
      },
      onAuthStateChange: (callback: (event: string, session: LocalSession | null) => void) => {
        listeners.add(callback);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                listeners.delete(callback);
              },
            },
          },
        };
      },
      signInWithPassword: async ({ email }: { email: string; password: string }) => {
        const cleanEmail = email?.trim() || DEFAULT_USER_EMAIL;
        writeAuthState({ signedOut: false, email: cleanEmail });
        const db = readDb();
        if (!db.profiles.some((p) => p.id === DEFAULT_USER_ID)) {
          db.profiles.push({
            id: DEFAULT_USER_ID,
            email: cleanEmail,
            full_name: cleanEmail.split('@')[0] || 'Founder',
            avatar_url: null,
            created_at: nowIso(),
            updated_at: nowIso(),
          });
          writeDb(db);
        }
        const session = makeSession(cleanEmail, DEFAULT_USER_ID);
        notify('SIGNED_IN', session);
        return { data: { user: session.user, session }, error: null };
      },
      signOut: async () => {
        const auth = readAuthState();
        writeAuthState({ signedOut: true, email: auth.email });
        notify('SIGNED_OUT', null);
        return { error: null };
      },
    },
    from: (table: string) => new LocalQueryBuilder(table),
    functions: {
      invoke: async (functionName: string, options?: { body?: { type?: string } }) => {
        if (functionName === 'heartbeat') {
          return { data: { ok: true, mode: 'local' }, error: null };
        }
        if (functionName === 'ai-assistant') {
          if (options?.body?.type === 'enhance') {
            return {
              data: null,
              error: {
                message:
                  'AI text enhancement requires Supabase Edge Functions. Configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to enable it.',
              },
            };
          }
          return {
            data: {
              message:
                'Running in local preview mode (Supabase is not configured). You can manage companies, habits, tasks, Kanban boards, notes, calendar events, and dictionary entries directly in the app — data is saved in your browser.',
              toolCalls: [],
            },
            error: null,
          };
        }
        return { data: null, error: { message: `Function "${functionName}" unavailable in local mode` } };
      },
    },
  };
}
