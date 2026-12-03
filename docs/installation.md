# Installation

Requires **Node.js 20+**.

Latest release from GitHub (recommended — tracks the newest protocol fixes):

```bash
npm install github:TristanCage/Bailey#v6.8.3 --allow-git=all
```

or with yarn:

```bash
yarn add github:TristanCage/Bailey#v6.8.3
```

Published npm snapshots (may lag behind GitHub tags):

```bash
npm install @tristancage/baileys
```

Optional peers (only install what you use):

```bash
npm i qrcode-terminal   # render QR in the terminal
npm i keyv @keyv/redis  # Keyv auth backend
```

Verify the install:

```js
import { version } from '@tristancage/baileys';
console.log(version); // [2, 3000, 1057002372]
```
