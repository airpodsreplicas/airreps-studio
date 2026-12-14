/**
 * Private blob storage for report JSON and attachments.
 *
 * Two backends behind one interface:
 *   - R2 (`REPORTS_BUCKET`): the intended home. Retention is a bucket lifecycle rule.
 *   - KV (`REPORTS_KV`): used while R2 is not enabled on the account. Every value
 *     is written with a 90-day expiry, so retention needs no extra moving part.
 *
 * Writes go to R2 when it is bound, otherwise to KV. Reads and deletes try both,
 * so binding R2 later needs no migration: older reports stay readable from KV
 * until they expire.
 */

import { REPORT_RETENTION_DAYS } from "../../../src/report/schema";

export interface StoredBlob {
  body: ArrayBuffer;
  contentType: string;
}

export interface BlobStore {
  put(key: string, body: ArrayBuffer | string, contentType: string): Promise<void>;
  get(key: string): Promise<StoredBlob | null>;
  delete(keys: string[]): Promise<void>;
}

const RETENTION_SECONDS = REPORT_RETENTION_DAYS * 24 * 60 * 60;

export function r2BlobStore(bucket: R2Bucket): BlobStore {
  return {
    async put(key, body, contentType) {
      await bucket.put(key, body, { httpMetadata: { contentType } });
    },
    async get(key) {
      const object = await bucket.get(key);
      if (!object) return null;
      return {
        body: await object.arrayBuffer(),
        contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
      };
    },
    async delete(keys) {
      if (keys.length > 0) await bucket.delete(keys);
    },
  };
}

export function kvBlobStore(kv: KVNamespace): BlobStore {
  return {
    async put(key, body, contentType) {
      await kv.put(key, body, {
        expirationTtl: RETENTION_SECONDS,
        metadata: { contentType },
      });
    },
    async get(key) {
      const { value, metadata } = await kv.getWithMetadata<{ contentType?: string }>(
        key,
        "arrayBuffer",
      );
      if (value === null) return null;
      return { body: value, contentType: metadata?.contentType ?? "application/octet-stream" };
    },
    async delete(keys) {
      for (const key of keys) await kv.delete(key);
    },
  };
}

export function createBlobStore(env: {
  REPORTS_BUCKET?: R2Bucket;
  REPORTS_KV?: KVNamespace;
}): BlobStore {
  const stores: BlobStore[] = [];
  if (env.REPORTS_BUCKET) stores.push(r2BlobStore(env.REPORTS_BUCKET));
  if (env.REPORTS_KV) stores.push(kvBlobStore(env.REPORTS_KV));
  if (stores.length === 0) throw new Error("No blob store is bound (REPORTS_BUCKET or REPORTS_KV)");
  const [primary] = stores;
  return {
    put: (key, body, contentType) => primary.put(key, body, contentType),
    async get(key) {
      for (const store of stores) {
        const blob = await store.get(key);
        if (blob) return blob;
      }
      return null;
    },
    async delete(keys) {
      for (const store of stores) await store.delete(keys);
    },
  };
}
