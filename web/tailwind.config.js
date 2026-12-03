import { fileURLToPath } from 'node:url';

/** @type {import('tailwindcss').Config} */
export default {
  // Tailwind 的 content 相对 cwd 解析，从仓库根调用 vite 时会找不到文件。
  // 这里用绝对路径，保证无论从哪个目录构建都能扫描到模板。
  content: [
    fileURLToPath(new URL('./index.html', import.meta.url)),
    fileURLToPath(new URL('./src/**/*.{js,jsx}', import.meta.url)),
  ],
  theme: {
    extend: {},
  },
  plugins: [],
};
