import { describe, expect, it } from 'vitest';
import { nextLineNo } from './line-no.js';

describe('nextLineNo', () => {
  it('同一测试文件内连续取号互不重复，(headerId, lineNo) 唯一索引不会被测试数据偶发撞上', () => {
    const numbers = Array.from({ length: 1000 }, () => nextLineNo());
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('自动行号避开用例里手写的小行号（≤ 1000），两者混在同一张头下也不冲突', () => {
    expect(nextLineNo()).toBeGreaterThan(1000);
    expect(Number.isSafeInteger(nextLineNo())).toBe(true);
  });
});
