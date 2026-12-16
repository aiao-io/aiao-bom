// 签名比对夹具：v1 与 v2 导出同样的名字、同样的种类，只有签名不同（或只是写法不同）。
export interface Options {
  strict: boolean;
  label?: string;
}

export type Phase = 'idle' | 'loading' | 'done';

/** 只是联合成员的书写顺序不同，签名必须相同。 */
export type Mode = 'a' | 'b' | 'c';

export function run(options: Options): string {
  return String(options.strict);
}

export const toLabel = (value: number): string => String(value);

export class Engine {
  static readonly version: string = '1';
  private secret = 0;
  #hidden = 0;
  constructor(readonly name: string) {}
  start(speed: number): void {
    this.secret = speed + this.#hidden;
  }
}

export interface Box<T extends object = Options> {
  value: T | null;
}
