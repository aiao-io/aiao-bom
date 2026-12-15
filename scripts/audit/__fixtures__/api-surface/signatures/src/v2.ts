// 签名比对夹具：v1 与 v2 导出同样的名字、同样的种类，只有签名不同（或只是写法不同）。
export interface Options {
  strict: boolean;
  label: string;
}

export type Phase = 'idle' | 'loading' | 'done' | 'error';

/** 只是联合成员的书写顺序不同，签名必须相同。 */
export type Mode = 'c' | 'a' | 'b';

export function run(options: Options, retries: number): string {
  return String(options.strict) + retries;
}

export const toLabel = (value: number): number => value;

export class Engine {
  static readonly version: string = '1';
  private secret = 'changed';
  #hidden = 'changed';
  constructor(
    readonly name: string,
    readonly power: number
  ) {}
  start(speed: number): void {
    this.secret = String(speed) + this.#hidden;
  }
}

export interface Box<T extends object = Options> {
  value: T;
}
