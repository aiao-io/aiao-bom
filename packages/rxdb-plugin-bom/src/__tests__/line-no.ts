/**
 * @fileoverview 测试数据的 BOM 行号。
 *
 * `bom_line` 有 `(headerId, lineNo)` 唯一索引。用例原来用 `10 + Math.floor(Math.random() * N)` 现取行号，
 * 同一张头下两次取到同一个数就撞唯一索引，表现为与被测逻辑无关的偶发失败
 * （CI 曾在 `bom-substitute.spec.ts` 的 pglite 用例上报 `idx_bom_line_header_line_no` 冲突）。
 * 改成文件内单调递增的计数，从 1000 之后开始，避开用例里手写的小行号（10、20、…、500）。
 */

let last = 1000;

/** 返回本测试文件内唯一、且大于 1000 的行号。 */
export const nextLineNo = (): number => ++last;
