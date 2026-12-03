import { fileURLToPath } from 'node:url';

// Tailwind 默认从 cwd 查找 tailwind.config.js，而构建时 cwd 通常是仓库根。
// 这里显式指向 web/ 下的配置，保证从任意目录构建都能正确扫描模板。
const tailwindConfig = fileURLToPath(new URL('./tailwind.config.js', import.meta.url));

export default {
  plugins: {
    tailwindcss: { config: tailwindConfig },
    autoprefixer: {},
  },
};
