import { Pool, PoolClient } from 'pg';
import Redis from 'ioredis';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppEnv } from './env';

export type ModuleName = 'naukri' | 'global';
export type TenantType = 'INSTITUTE' | 'INDIVIDUAL';
export type PlatformRole = 'FATHER_ADMIN' | 'INSTITUTE_ADMIN' | 'INDIVIDUAL_USER' | 'OPS_SUPPORT' | 'EMPLOYER_USER' | 'CONCIERGE_OPERATOR';
export type PortalStatus =
  | 'NOT_CONNECTED'
  | 'SETUP_IN_PROGRESS'
  | 'OTP_RELAY_PENDING'
  | 'ACTIVE'
  | 'OTP_REQUIRED'
  | 'PAUSED'
  | 'SETUP_FAILED';
export type WorkStatus = 'FRESHER' | 'EXPERIENCED';

export interface InstituteRow {
  id: string;
  name: string;
  admin_email: string;
  status: 'ACTIVE' | 'PAUSED' | 'REVOKED';
  granted_modules: ModuleName[];
  granted_regions: string[];
  max_candidates: number;
  candidates_created_count: number;
  token_limit: number;
  tokens_used: number;
  daily_apply_cap_per_candidate: number;
  created_at: string;
}

export interface CandidateRow {
  id: string;
  tenant_type: TenantType;
  institute_id: string | null;
  locked_full_name: string;
  email: string | null;
  phone: string | null;
  current_location: string | null;
  work_status?: WorkStatus;
  total_experience_years?: number;
  current_ctc?: string | null;
  expected_ctc?: string | null;
  notice_period?: string | null;
  granted_modules: ModuleName[];
  target_regions: string[];
  target_roles: string[];
  approved_keywords: string[];
  daily_apply_cap: number;
  base_cv_html: string | null;
  existing_cv_score: number | null;
  master_cv_score: number | null;
  cv_rating_breakdown: Record<string, unknown>;
  naukri_email?: string | null;
  encrypted_naukri_password?: string | null;
  encrypted_naukri_storage_state?: string | null;
  naukri_status?: PortalStatus;
  global_status?: string;
  encrypted_password: string | null;
  encrypted_storage_state: string | null;
  status: 'PENDING_SESSION' | 'ACTIVE' | 'VERIFICATION_REQUIRED' | 'OTP_REQUIRED' | 'PAUSED';
  name_mismatch_flag: boolean;
  mismatch_detected_name: string | null;
  auto_apply_paused: boolean;
  applied_history: unknown[];
  created_at: string;
}

export interface PlatformUserRow {
  id: string;
  email: string;
  password_hash: string;
  role: PlatformRole;
  institute_id: string | null;
  candidate_id: string | null;
  employer_id?: string | null;
  must_reset_password: boolean;
  is_active: boolean;
  is_login_revoked: boolean;
  created_at: string;
}

export interface DbResult<T = any> {
  data: T;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

function safeIdent(name: string): string {
  const clean = name.trim().replace(/^public\./, '');
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(clean)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return `"${clean}"`;
}

function parseSelectCols(cols?: string): string {
  if (!cols || cols.trim() === '*') return '*';
  return cols
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => (c === '*' ? '*' : safeIdent(c)))
    .join(', ');
}

function isPlainObject(v: unknown): boolean {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v);
}

function serializeParam(v: unknown): unknown {
  if (v === undefined) return null;
  if (isPlainObject(v)) return JSON.stringify(v);
  if (Array.isArray(v) && v.some((x) => isPlainObject(x))) return JSON.stringify(v);
  return v;
}

interface FilterClause {
  col: string;
  op: '=' | '!=' | '>' | '>=' | '<' | '<=' | 'ILIKE' | 'LIKE' | 'IN' | 'IS' | 'IS NOT' | 'OR_RAW';
  val: unknown;
}

class PgQueryBuilder<T = any[]> implements PromiseLike<DbResult<T>> {
  private op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private selectCols = '*';
  private wantReturning = false;
  private countMode: 'exact' | null = null;
  private headOnly = false;
  private payload: unknown = null;
  private upsertConflict = '';
  private filters: FilterClause[] = [];
  private orders: Array<{ col: string; asc: boolean }> = [];
  private limitVal: number | null = null;
  private offsetVal: number | null = null;
  private singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

  constructor(private readonly runner: Pool | PoolClient, private readonly table: string) {}

  select(columns = '*', opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): this {
    if (this.op === 'select') {
      this.selectCols = columns;
    } else {
      this.selectCols = columns;
      this.wantReturning = true;
    }
    if (opts?.count) this.countMode = 'exact';
    if (opts?.head) this.headOnly = true;
    return this;
  }

  insert(rows: Record<string, unknown> | Array<Record<string, unknown>>): this {
    this.op = 'insert';
    this.payload = rows;
    return this;
  }

  upsert(rows: Record<string, unknown> | Array<Record<string, unknown>>, opts?: { onConflict?: string }): this {
    this.op = 'upsert';
    this.payload = rows;
    this.upsertConflict = opts?.onConflict || 'id';
    return this;
  }

  update(patch: Record<string, unknown>): this {
    this.op = 'update';
    this.payload = patch;
    return this;
  }

  delete(): this {
    this.op = 'delete';
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ col, op: '=', val });
    return this;
  }
  neq(col: string, val: unknown): this {
    this.filters.push({ col, op: '!=', val });
    return this;
  }
  gt(col: string, val: unknown): this {
    this.filters.push({ col, op: '>', val });
    return this;
  }
  gte(col: string, val: unknown): this {
    this.filters.push({ col, op: '>=', val });
    return this;
  }
  lt(col: string, val: unknown): this {
    this.filters.push({ col, op: '<', val });
    return this;
  }
  lte(col: string, val: unknown): this {
    this.filters.push({ col, op: '<=', val });
    return this;
  }
  ilike(col: string, val: string): this {
    this.filters.push({ col, op: 'ILIKE', val });
    return this;
  }
  like(col: string, val: string): this {
    this.filters.push({ col, op: 'LIKE', val });
    return this;
  }
  in(col: string, vals: unknown[]): this {
    this.filters.push({ col, op: 'IN', val: vals });
    return this;
  }
  is(col: string, val: null | boolean): this {
    this.filters.push({ col, op: 'IS', val });
    return this;
  }
  not(col: string, op: string, val: unknown): this {
    if (op === 'is' && val === null) {
      this.filters.push({ col, op: 'IS NOT', val: null });
    } else if (op === 'eq') {
      this.filters.push({ col, op: '!=', val });
    } else {
      this.filters.push({ col, op: '!=', val });
    }
    return this;
  }
  or(expr: string): this {
    this.filters.push({ col: '', op: 'OR_RAW', val: expr });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orders.push({ col, asc: opts?.ascending !== false });
    return this;
  }

  limit(n: number): this {
    this.limitVal = n;
    return this;
  }

  range(from: number, to: number): this {
    this.offsetVal = Math.max(0, from);
    this.limitVal = Math.max(0, to - from + 1);
    return this;
  }

  single(): PgQueryBuilder<any> {
    this.singleMode = 'single';
    return this as unknown as PgQueryBuilder<any>;
  }

  maybeSingle(): PgQueryBuilder<any> {
    this.singleMode = 'maybeSingle';
    return this as unknown as PgQueryBuilder<any>;
  }

  private buildWhere(params: unknown[]): string {
    if (!this.filters.length) return '';
    const parts: string[] = [];
    for (const f of this.filters) {
      if (f.op === 'OR_RAW') {
        const raw = String(f.val || '');
        const sub = raw.split(',').map((token) => {
          const m = token.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|ilike|is)\.(.+)$/);
          if (!m) return 'TRUE';
          const [, c, o, v] = m;
          if (o === 'is' && v === 'null') return `${safeIdent(c)} IS NULL`;
          params.push(v);
          const sqlOp = o === 'eq' ? '=' : o === 'neq' ? '!=' : 'ILIKE';
          return `${safeIdent(c)} ${sqlOp} $${params.length}`;
        });
        parts.push(`(${sub.join(' OR ')})`);
      } else if (f.op === 'IS' || f.op === 'IS NOT') {
        if (f.val === null) parts.push(`${safeIdent(f.col)} ${f.op} NULL`);
        else parts.push(`${safeIdent(f.col)} ${f.op} ${f.val ? 'TRUE' : 'FALSE'}`);
      } else if (f.op === 'IN') {
        const arr = Array.isArray(f.val) ? f.val : [];
        if (arr.length === 0) {
          parts.push('FALSE');
        } else {
          const placeholders = arr.map((v) => {
            params.push(v);
            return `$${params.length}`;
          });
          parts.push(`${safeIdent(f.col)} IN (${placeholders.join(', ')})`);
        }
      } else {
        params.push(serializeParam(f.val));
        parts.push(`${safeIdent(f.col)} ${f.op} $${params.length}`);
      }
    }
    return ` WHERE ${parts.join(' AND ')}`;
  }

  private async execute(): Promise<DbResult<any>> {
    try {
      const tbl = safeIdent(this.table);
      const params: unknown[] = [];

      if (this.op === 'select') {
        const whereSql = this.buildWhere(params);
        let totalCount: number | null = null;
        if (this.countMode === 'exact') {
          const cRes = await this.runner.query(`SELECT COUNT(*)::int AS cnt FROM ${tbl}${whereSql}`, params);
          totalCount = Number(cRes.rows[0]?.cnt ?? 0);
          if (this.headOnly) {
            return { data: null, error: null, count: totalCount };
          }
        }
        const orderSql = this.orders.length
          ? ` ORDER BY ${this.orders.map((o) => `${safeIdent(o.col)} ${o.asc ? 'ASC' : 'DESC'}`).join(', ')}`
          : '';
        const limitSql = this.limitVal !== null ? ` LIMIT ${Number(this.limitVal)}` : '';
        const offsetSql = this.offsetVal !== null ? ` OFFSET ${Number(this.offsetVal)}` : '';
        const sql = `SELECT ${parseSelectCols(this.selectCols)} FROM ${tbl}${whereSql}${orderSql}${limitSql}${offsetSql}`;
        const res = await this.runner.query(sql, params);
        return this.formatResult(res.rows, totalCount);
      }

      if (this.op === 'insert' || this.op === 'upsert') {
        const rows = Array.isArray(this.payload)
          ? (this.payload as Record<string, unknown>[])
          : [this.payload as Record<string, unknown>];
        if (!rows.length) return { data: [], error: null };
        const keySet = new Set<string>();
        rows.forEach((r) => Object.keys(r || {}).forEach((k) => keySet.add(k)));
        const cols = Array.from(keySet);
        const colSql = cols.map(safeIdent).join(', ');
        const valueTuples = rows.map((row) => {
          const ph = cols.map((c) => {
            params.push(serializeParam(row[c]));
            return `$${params.length}`;
          });
          return `(${ph.join(', ')})`;
        });
        let conflictSql = '';
        if (this.op === 'upsert') {
          const conflictCols = this.upsertConflict
            .split(',')
            .map((c) => safeIdent(c.trim()))
            .join(', ');
          const updateCols = cols
            .filter((c) => !this.upsertConflict.split(',').map((x) => x.trim()).includes(c))
            .map((c) => `${safeIdent(c)} = EXCLUDED.${safeIdent(c)}`)
            .join(', ');
          conflictSql = updateCols
            ? ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${updateCols}`
            : ` ON CONFLICT (${conflictCols}) DO NOTHING`;
        }
        const retSql = this.wantReturning ? ` RETURNING ${parseSelectCols(this.selectCols)}` : '';
        const sql = `INSERT INTO ${tbl} (${colSql}) VALUES ${valueTuples.join(', ')}${conflictSql}${retSql}`;
        const res = await this.runner.query(sql, params);
        return this.formatResult(res.rows, null);
      }

      if (this.op === 'update') {
        const patch = (this.payload || {}) as Record<string, unknown>;
        const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
        if (!entries.length) return { data: null, error: null };
        const setParts = entries.map(([k, v]) => {
          params.push(serializeParam(v));
          return `${safeIdent(k)} = $${params.length}`;
        });
        const whereSql = this.buildWhere(params);
        const retSql = this.wantReturning ? ` RETURNING ${parseSelectCols(this.selectCols)}` : '';
        const sql = `UPDATE ${tbl} SET ${setParts.join(', ')}${whereSql}${retSql}`;
        const res = await this.runner.query(sql, params);
        return this.formatResult(res.rows, null);
      }

      if (this.op === 'delete') {
        const whereSql = this.buildWhere(params);
        const retSql = this.wantReturning ? ` RETURNING ${parseSelectCols(this.selectCols)}` : '';
        const sql = `DELETE FROM ${tbl}${whereSql}${retSql}`;
        const res = await this.runner.query(sql, params);
        return this.formatResult(res.rows, null);
      }

      return { data: null, error: null };
    } catch (err: any) {
      return {
        data: null,
        error: { message: err?.message || String(err), code: err?.code },
      };
    }
  }

  private formatResult(rows: any[], count: number | null): DbResult<any> {
    if (this.singleMode === 'single') {
      if (!rows.length) {
        return { data: null, error: { message: 'No rows found', code: 'PGRST116' }, count };
      }
      return { data: rows[0], error: null, count };
    }
    if (this.singleMode === 'maybeSingle') {
      return { data: rows[0] ?? null, error: null, count };
    }
    return { data: rows, error: null, count };
  }

  then<TResult1 = DbResult<T>, TResult2 = never>(
    onfulfilled?: ((value: DbResult<T>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

class MinioStorageFacade {
  private readonly s3: S3Client;
  private readonly publicS3: S3Client;
  private readonly ensuredBuckets = new Set<string>();

  constructor(env: AppEnv) {
    const credentials = { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY };
    this.s3 = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: true,
      credentials,
    });
    this.publicS3 = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_PUBLIC_ENDPOINT,
      forcePathStyle: true,
      credentials,
    });
  }

  private async ensureBucket(bucket: string): Promise<void> {
    if (this.ensuredBuckets.has(bucket)) return;
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => {});
    }
    this.ensuredBuckets.add(bucket);
  }

  from(bucket: string) {
    return {
      upload: async (
        objectKey: string,
        body: Buffer | Uint8Array | string,
        opts?: { contentType?: string; upsert?: boolean }
      ): Promise<{ data: { path: string } | null; error: { message: string } | null }> => {
        try {
          await this.ensureBucket(bucket);
          await this.s3.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: objectKey,
              Body: body,
              ContentType: opts?.contentType || 'application/octet-stream',
            })
          );
          return { data: { path: objectKey }, error: null };
        } catch (err: any) {
          return { data: null, error: { message: err?.message || String(err) } };
        }
      },
      createSignedUrl: async (
        objectKey: string,
        expiresInSec: number
      ): Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }> => {
        try {
          const signedUrl = await getSignedUrl(
            this.publicS3,
            new GetObjectCommand({ Bucket: bucket, Key: objectKey }),
            { expiresIn: expiresInSec }
          );
          return { data: { signedUrl }, error: null };
        } catch (err: any) {
          return { data: null, error: { message: err?.message || String(err) } };
        }
      },
    };
  }
}

export class PgDbClient {
  public readonly pool: Pool;
  public readonly storage: MinioStorageFacade;

  constructor(env: AppEnv) {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 20,
      idleTimeoutMillis: 30_000,
    });
    this.storage = new MinioStorageFacade(env);
  }

  from(table: string): PgQueryBuilder<any[]> {
    return new PgQueryBuilder<any[]>(this.pool, table);
  }

  async rpc<T = any>(fnName: string, args: Record<string, unknown> = {}): Promise<DbResult<T>> {
    try {
      const fn = safeIdent(fnName);
      const entries = Object.entries(args);
      const params: unknown[] = [];
      const argSql = entries
        .map(([k, v]) => {
          params.push(serializeParam(v));
          return `${safeIdent(k)} => $${params.length}`;
        })
        .join(', ');
      const res = await this.pool.query(`SELECT ${fn}(${argSql}) AS result`, params);
      return { data: (res.rows[0]?.result ?? null) as T, error: null };
    } catch (err: any) {
      return { data: null as unknown as T, error: { message: err?.message || String(err), code: err?.code } };
    }
  }

  /**
   * Executes a callback inside a PostgreSQL transaction with standard RLS
   * session variables (`app.current_tenant_id`, `app.current_user_id`, `app.role`).
   */
  async withRlsContext<T>(
    ctx: { tenantId?: string | null; userId?: string | null; role?: string | null },
    fn: (tx: { from: (table: string) => PgQueryBuilder; query: PoolClient['query'] }) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (ctx.tenantId) {
        await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [ctx.tenantId]);
      }
      if (ctx.userId) {
        await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [ctx.userId]);
      }
      if (ctx.role) {
        await client.query(`SELECT set_config('app.role', $1, true)`, [ctx.role]);
      }
      const res = await fn({
        from: (table: string) => new PgQueryBuilder(client, table),
        query: client.query.bind(client),
      });
      await client.query('COMMIT');
      return res;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}

export type DbClient = PgDbClient;
// Backward-compatible type alias so existing worker modules compile with zero logic churn
export type SupabaseClient = PgDbClient;

export function createPgDb(env: AppEnv): PgDbClient {
  return new PgDbClient(env);
}

export function createSupabaseAdmin(env: AppEnv): PgDbClient {
  return createPgDb(env);
}

export function createRedisClient(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}
