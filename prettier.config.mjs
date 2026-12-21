/** @type {import("prettier").Config} */
const config = {
  printWidth: 110,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,   trailingComma: "all",   bracketSpacing: true,
  bracketSameLine: false,   arrowParens: "always",   endOfLine: "lf",

  // Plugins
  plugins: [],

  overrides: [
    {
      files: ["*.json", "*.jsonc"],
      options: { printWidth: 80 },
    },
    {
      files: ["*.md", "*.mdx"],
      options: {
        printWidth: 80,
        proseWrap: "always",
      },
    },
    {
      files: ["*.css"],
      options: { singleQuote: false },
    },
  ],
};

export default config;
