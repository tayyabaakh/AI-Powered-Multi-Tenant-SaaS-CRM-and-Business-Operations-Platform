import type { Request, Response } from 'express';
import { getOrganizationContext } from '../../middleware/organization-context.js';
import type {
  CreateDealInput,
  DealFilterQuery,
  ListDealsQuery,
  MoveDealInput,
  UpdateDealInput,
} from './deals.schema.js';
import {
  createDeal,
  deleteDeal,
  getDeal,
  getDeals,
  getDealSummary,
  updateDeal,
} from './deals.service.js';

// Express 5 passes rejected promises to the error handler.
type DealRequest = Request<{ id: string }>;

export async function listDealsController(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ListDealsQuery;
  res.status(200).json(await getDeals(getOrganizationContext(req), query));
}

export async function getDealSummaryController(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as DealFilterQuery;
  const currencies = await getDealSummary(getOrganizationContext(req), query);
  res.status(200).json({ summary: { currencies } });
}

export async function getDealController(req: DealRequest, res: Response): Promise<void> {
  res.status(200).json(await getDeal(getOrganizationContext(req), req.params.id));
}

export async function createDealController(req: Request, res: Response): Promise<void> {
  const deal = await createDeal(getOrganizationContext(req), req.body as CreateDealInput);
  res.status(201).json({ deal });
}

/** For both PATCH routes: a move is an update that names only the stage. */
export async function updateDealController(req: DealRequest, res: Response): Promise<void> {
  const changes = req.body as UpdateDealInput | MoveDealInput;
  const deal = await updateDeal(getOrganizationContext(req), req.params.id, changes);
  res.status(200).json({ deal });
}

export async function deleteDealController(req: DealRequest, res: Response): Promise<void> {
  await deleteDeal(getOrganizationContext(req), req.params.id);
  res.status(204).end();
}
