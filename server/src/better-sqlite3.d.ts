declare module 'better-sqlite3' {
  import { EventEmitter } from 'events';
  
  export interface DatabaseOptions {
    readonly?: boolean;
    fileMustExist?: boolean;
    timeout?: number;
    verbose?: (...args: any[]) => void;
  }

  export interface RunResult {
    changes: number;
    lastInsertRowid: number;
  }

  export interface Statement {
    run(...params: any[]): RunResult;
    get(...params: any[]): any;
    all(...params: any[]): any[];
    finalize(): void;
  }

  export class Database extends EventEmitter {
    constructor(filename: string, options?: DatabaseOptions);
    prepare(sql: string): Statement;
    exec(sql: string): this;
    pragma(pragma: string, options?: { simple?: boolean }): any;
    close(): void;
    backup(destination: string | Database, options?: { progress?: (info: any) => void }): Promise<void>;
    transaction<T extends (...args: any[]) => any>(fn: T): T;
  }

  export default Database;
}


