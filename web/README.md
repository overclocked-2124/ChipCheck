# ChipCheck website

Next.js + [BoardUI](https://www.boardui.com/components) (components are copied into `components/`).

```bash
npm install
npm run dev     # http://127.0.0.1:3000
```

Without a backend it runs on simulated data, labelled as such. To connect the FastAPI backend:

```bash
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000 npm run dev
```

The backend must implement the endpoints and events in `lib/contract.ts` and allow this origin (CORS).
