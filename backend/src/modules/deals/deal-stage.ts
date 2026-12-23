import { AppError } from '../../common/app-error.js';
import { isClosedStage, STAGE_PROBABILITY, type DealStage } from '../../common/deal-pipeline.js';

export interface PipelineState {
  stage: DealStage;
  probability: number;
  /** Set exactly while the deal is closed. */
  actualCloseDate: string | null;
}

export type PipelineChange = {
  [Field in keyof PipelineState]?: PipelineState[Field] | undefined;
};

const invalid = (field: keyof PipelineState, message: string): AppError =>
  new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
    fieldErrors: { [field]: [message] },
  });

/** Today in UTC, plus a number of days. */
const day = (offset = 0): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * Works out stage, probability and close date together, so that they always fit each other:
 * - Entering a stage sets its usual probability, unless the change names another one.
 * - A closed deal is 100 % (won) or 0 % (lost) and has a close date, which is today by default.
 * - An open deal has no close date.
 */
export function applyPipelineChange(
  current: PipelineState | null,
  change: PipelineChange,
): PipelineState {
  const stage = change.stage ?? current?.stage ?? 'lead';
  const hasMoved = stage !== current?.stage;
  const usual = STAGE_PROBABILITY[stage];

  if (!isClosedStage(stage)) {
    if (change.actualCloseDate) {
      throw invalid('actualCloseDate', 'Only a closed deal has an actual close date');
    }
    const probability = change.probability ?? (hasMoved ? usual : current.probability);
    return { stage, probability, actualCloseDate: null };
  }

  if (change.probability !== undefined && change.probability !== usual) {
    throw invalid('probability', `The probability of this stage is always ${usual}`);
  }
  if (change.actualCloseDate === null) {
    throw invalid('actualCloseDate', 'A closed deal needs an actual close date');
  }
  // Tomorrow in UTC is already today further east.
  if (change.actualCloseDate && change.actualCloseDate > day(1)) {
    throw invalid('actualCloseDate', 'The actual close date cannot be in the future');
  }
  const kept = hasMoved ? null : current.actualCloseDate;
  return { stage, probability: usual, actualCloseDate: change.actualCloseDate ?? kept ?? day() };
}
