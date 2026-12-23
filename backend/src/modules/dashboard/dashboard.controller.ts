import type { Request, Response } from 'express';
import { getOrganizationContext } from '../../middleware/organization-context.js';
import type { DashboardQuery } from './dashboard.schema.js';
import { getOverview, getPipeline, getRecentActivity } from './dashboard.service.js';

const readQuery = (req: Request): DashboardQuery => req.query as unknown as DashboardQuery;

export async function getOverviewController(req: Request, res: Response): Promise<void> {
  const overview = await getOverview(getOrganizationContext(req), readQuery(req));
  res.status(200).json({ overview });
}

export async function getPipelineController(req: Request, res: Response): Promise<void> {
  const pipeline = await getPipeline(getOrganizationContext(req), readQuery(req));
  res.status(200).json({ pipeline });
}

export async function getRecentActivityController(req: Request, res: Response): Promise<void> {
  const recentActivity = await getRecentActivity(getOrganizationContext(req), readQuery(req));
  res.status(200).json({ recentActivity });
}
