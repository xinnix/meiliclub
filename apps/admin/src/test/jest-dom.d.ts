/**
 * jest-dom matcher 类型增强（vitest）。
 *
 * 运行时注册由 setup.ts 的 `import '@testing-library/jest-dom/vitest'` 负责；
 * 但该包自带的 types/vitest.d.ts 内部 `import 'vitest'` 依赖 pnpm 把 vitest 提升到
 * `.pnpm/node_modules`，CI 上该提升不稳定（本地通过、CI tsc 报 TS2339）。这里从
 * apps/admin 自身的依赖解析路径补齐同一份模块增强，保证 type-check 在任何安装布局下都稳定。
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-empty-object-type */
import 'vitest';
import type matchers from '@testing-library/jest-dom/matchers';

declare module 'vitest' {
  interface Assertion<T = any> extends matchers.TestingLibraryMatchers<any, T> {}
  interface AsymmetricMatchersContaining extends matchers.TestingLibraryMatchers<any, any> {}
}
