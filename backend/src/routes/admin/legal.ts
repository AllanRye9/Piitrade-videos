import { Router, Response } from 'express';
import { AuthedRequest, requirePermission } from '../../middleware/requireAdmin';
import { audit } from '../../lib/core/audit';
import { LEGAL_LIMITS, LEGAL_SLUGS, getLegalPage, parseSlug, resetLegalPage, saveLegalPage } from '../../lib/core/legal';

const router = Router();

// GET /api/admin/legal — each page and whether it has been replaced.
router.get('/', requirePermission('settings.view'), async (_req: AuthedRequest, res: Response) => {
  const pages = await Promise.all(
    LEGAL_SLUGS.map(async (slug) => {
      const p = await getLegalPage(slug);
      return { slug, custom: !!p, title: p?.title ?? null, lastUpdated: p?.lastUpdated ?? null, updatedAt: p?.updatedAt ?? null, updatedBy: p?.updatedBy ?? null };
    })
  );
  res.json({ pages, limits: LEGAL_LIMITS });
});

// GET /api/admin/legal/:slug — the saved replacement text (custom: false when the built-in text applies).
router.get('/:slug', requirePermission('settings.view'), async (req: AuthedRequest, res: Response) => {
  const slug = parseSlug(req.params.slug);
  const p = await getLegalPage(slug);
  res.json(p ? { custom: true, ...p } : { slug, custom: false });
});

// PUT /api/admin/legal/:slug — { title, lastUpdated, body (Markdown) }.
router.put('/:slug', requirePermission('settings.edit'), async (req: AuthedRequest, res: Response) => {
  const slug = parseSlug(req.params.slug);
  const saved = await saveLegalPage(slug, req.body, req.admin!.email);
  audit(req, 'legal.update', 'legal', slug, `${saved.title} (${saved.body.length} characters)`);
  res.json({ custom: true, ...saved });
});

// DELETE /api/admin/legal/:slug — back to the built-in text.
router.delete('/:slug', requirePermission('settings.edit'), async (req: AuthedRequest, res: Response) => {
  const slug = parseSlug(req.params.slug);
  await resetLegalPage(slug);
  audit(req, 'legal.reset', 'legal', slug);
  res.json({ slug, custom: false });
});

export default router;
