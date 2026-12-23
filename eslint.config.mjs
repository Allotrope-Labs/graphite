import obsidian from 'eslint-plugin-obsidianmd';

export default [
  { ignores: ['main.js','engine-worker.js','dist/**','node_modules/**','.opencode/**'] },
  ...obsidian.configs.recommended,
  { files:['src/**/*.js','engine/**/*.js'],
    // Bun wraps each CommonJS module. Parse file scopes separately and declare
    // only the source constants supplied by the release build.
    languageOptions:{sourceType:'module',globals:Object.fromEntries([
      'GRAPHITE_TILE_WORKER_SOURCE','GRAPHITE_TUTORIAL_BASE64','GRAPHITE_SPLASH_ASSETS',
      'GRAPHITE_ENGINE_WORKER_SOURCE','GRAPHITE_PEN_PRESSURE_SOURCE','GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE'
    ].map(key=>[key,'readonly']))},
    rules:{'no-empty':['error',{allowEmptyCatch:true}], 'no-constant-condition':['error',{checkLoops:false}],
      'no-useless-escape':'warn','no-irregular-whitespace':['error',{skipTemplates:true}]}
  },
  // These validators deliberately reject control bytes or escape non-ASCII.
  { files:['src/storage/migration.js','engine/{file-links,web-links,serialization}.js'],rules:{'no-control-regex':'warn'} },
  // Wrappers need both the host's dynamic `this` and their owning adapter.
  { files:['src/obsidian-*/**/*.js'],rules:{'@typescript-eslint/no-this-alias':['error',{allowedNames:['adapter','bridge','updater','decorator']}]} }
];
