export interface ObjectStorage {
  put(key: string, data: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<ArrayBuffer | null>;
}

export class R2ObjectStorage implements ObjectStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, data: ArrayBuffer, contentType: string): Promise<void> {
    await this.bucket.put(key, data, {
      httpMetadata: { contentType },
    });
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    const object = await this.bucket.get(key);
    if (!object) {
      return null;
    }
    return object.arrayBuffer();
  }
}

export class InMemoryObjectStorage implements ObjectStorage {
  private readonly store = new Map<string, { data: ArrayBuffer; contentType: string }>();

  async put(key: string, data: ArrayBuffer, contentType: string): Promise<void> {
    this.store.set(key, {
      data: data.slice(0),
      contentType,
    });
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    return entry.data.slice(0);
  }
}
