declare module '@nocobase/database' {
  export type Transaction = any;
  export function defineCollection(options: any): any;
  export function extendCollection(options: any): any;
}

declare module 'node:crypto' {
  export function randomUUID(): string;
  export function createHash(name: string): {
    update(value: string): any;
    digest(encoding: string): string;
  };
}

declare module '@nocobase/actions' {
  export type Next = () => Promise<unknown>;
  export interface Context {
    auth?: { user?: any };
    state: any;
    db: any;
    app: any;
    action: any;
    request?: { body?: unknown };
    status: number;
    body: any;
    set(name: string, value: string): void;
    throw(status: number, message?: string): never;
  }
}

declare module '@nocobase/server' {
  export class Plugin {
    app: any;
    db: any;
  }
  export class Migration {
    app: any;
    db: any;
    plugin: any;
    sequelize: any;
  }
}
