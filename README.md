# TryFit Flat Railway MVP

This is a simple Railway-ready virtual clothing try-on MVP.

It intentionally uses:

- One Node/Express server
- One root `package.json`
- One root `server.js`
- One root `index.html`
- No Prisma
- No Next.js
- No TypeScript
- No folders required
- No external database required
- JSON file storage via `data.json`

## Railway deployment

1. Upload these root files to a GitHub repository.
2. Create a Railway project from that GitHub repository.
3. Do not set a root directory.
4. Railway should run:
   - Build: `npm run build`
   - Start: `npm run start`
5. Open the generated Railway domain.

## Environment variables

None are required.

Optional:

```env
PORT=3000
```

Railway provides `PORT` automatically.

## Features

- Signup/login with local session token
- Avatar profile with height, weight, measurements, optional image uploads
- Clothing input by title, link, barcode, image, category, material, notes
- Simple clothing classification
- Simple body estimation
- Fit recommendation logic
- 2.5D try-on SVG renderer
- Try-on history

## Notes

This is an MVP base. Railway filesystem storage can be reset on redeploy, so `data.json` is not a permanent production database. For production, replace JSON storage with Postgres, Supabase, or another persistent database later.
