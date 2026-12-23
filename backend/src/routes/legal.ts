import { Router, Request, Response } from 'express';
import { getLegalPage, parseSlug } from '../lib/core/legal';

const router = Router();

// GET /api/legal/:slug — public. { custom: false } means "show the built-in text".
router.get('/:slug', async (req: Request, res: Response) => {
  const slug = parseSlug(req.params.slug);
  const page = await getLegalPage(slug);
  res.set('Cache-Control', 'public, max-age=60');
  if (!page) return void res.json({ slug, custom: false });
  res.json({ slug, custom: true, title: page.title, lastUpdated: page.lastUpdated, body: page.body });
});

export default router;
