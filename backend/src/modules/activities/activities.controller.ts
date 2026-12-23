import type { Request, Response } from 'express';
import { getOrganizationContext } from '../../middleware/organization-context.js';
import type {
  CreateActivityInput,
  ListActivitiesQuery,
  UpdateActivityInput,
} from './activities.schema.js';
import {
  createActivity,
  deleteActivity,
  getActivities,
  getActivity,
  updateActivity,
} from './activities.service.js';

// Express 5 passes rejected promises to the error handler.
type ActivityRequest = Request<{ id: string }>;

export async function listActivitiesController(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ListActivitiesQuery;
  res.status(200).json(await getActivities(getOrganizationContext(req), query));
}

export async function getActivityController(req: ActivityRequest, res: Response): Promise<void> {
  const activity = await getActivity(getOrganizationContext(req), req.params.id);
  res.status(200).json({ activity });
}

export async function createActivityController(req: Request, res: Response): Promise<void> {
  const input = req.body as CreateActivityInput;
  res.status(201).json({ activity: await createActivity(getOrganizationContext(req), input) });
}

export async function updateActivityController(req: ActivityRequest, res: Response): Promise<void> {
  const input = req.body as UpdateActivityInput;
  const activity = await updateActivity(getOrganizationContext(req), req.params.id, input);
  res.status(200).json({ activity });
}

export async function deleteActivityController(req: ActivityRequest, res: Response): Promise<void> {
  await deleteActivity(getOrganizationContext(req), req.params.id);
  res.status(204).end();
}
