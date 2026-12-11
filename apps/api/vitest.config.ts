import { defineConfig } from 'vitest/config';
import typescript from 'typescript';

/**
 * Nest DI 依赖的 decorator 元数据插件。
 *
 * vitest 默认用 esbuild 转译 TS，而 esbuild 不实现 emitDecoratorMetadata：
 * `design:paramtypes` 缺失时，Nest injector 只能从 @Inject() 显式声明还原构造器依赖，
 * 依赖数组出现空洞（稀疏数组）；Array.prototype.map 跳过空洞而 Barrier 按 length 计数，
 * 整图编译（Test.createTestingModule().compile()）会静默死锁。生产 `nest build`（tsc）
 * 元数据完整，启动不受影响——此差异只在 vitest 转译管线下暴露。
 *
 * 因此用 typescript.transpileModule（支持 emitDecoratorMetadata）前置接管 src 下 TS 转译，
 * 编译参数与 tsconfig.json 对齐（module/target 除外：vite 管线要求 ESM）。
 */
const nestDecoratorMetadataPlugin = {
  name: 'tsc-decorator-metadata',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    const file = id.split('?')[0];
    if (
      !file.startsWith(`${process.cwd()}/src/`) ||
      !file.endsWith('.ts') ||
      file.endsWith('.d.ts')
    )
      return null;
    const out = typescript.transpileModule(code, {
      compilerOptions: {
        target: typescript.ScriptTarget.ES2022,
        module: typescript.ModuleKind.ESNext,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        useDefineForClassFields: false,
        esModuleInterop: true,
        skipLibCheck: true,
      },
      fileName: file,
    });
    return { code: out.outputText, map: null };
  },
};

export default defineConfig({
  plugins: [nestDecoratorMetadataPlugin],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/main.ts'],
    },
    setupFiles: ['src/test/setup.ts'],
  },
});
