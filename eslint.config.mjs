import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: [".next/**", "data/cache/**", "coverage/**"] },
  ...tseslint.configs.recommended,
);
