import { BaseController } from './BaseController.js';
import { responseLabService as service } from '../services/response-lab.service.js';

// Detailed generation inputs are retained for export, not sent on every UI poll.
const reviewTrial = ({ context, prepared, ...trial }) => ({
  ...trial,
  batches: trial.batches.map(({ writingPreferences, tournamentMemory, screeningAttempts, ...batch }) => ({
    ...batch,
    candidates: batch.candidates.map(({ prompt, options, promptArm, approach, move, ...candidate }) =>
      batch.comparison ? candidate : { ...candidate, approach, move })
  }))
});

class ResponseLabController extends BaseController {
  handle(fn) {
    return async (req, res) => {
      try {
        return this.sendJson(res, await fn(req), req.method === 'POST' ? 201 : 200);
      } catch (error) {
        return this.handleError(res, error, 'Response Lab request failed');
      }
    };
  }
}

const controller = new ResponseLabController();

export const listResponseLabs = controller.handle(req => service.listLabs(req.user.id));
export const createResponseLab = controller.handle(req => service.create(req.user.id, req.body, req.user));
export const getResponseLab = controller.handle(async req => {
  const { lab, trials } = await service.getLabWithTrials(req.user.id, req.params.id);
  return { lab, trials: trials.map(reviewTrial) };
});
export const deleteResponseLab = controller.handle(req => service.deleteLab(req.user.id, req.params.id));
export const exportResponseLab = controller.handle(req => service.export(req.user.id, req.params.id));
export const createResponseLabTrial = controller.handle(async req => reviewTrial(await service.newTrial(req.user.id, req.params.id, req.body)));
export const getResponseLabTrial = controller.handle(async req => reviewTrial(await service.getTrial(req.user.id, req.params.id)));
export const startResponseLabBatch = controller.handle(async req => reviewTrial(await service.start(req.user.id, req.params.id, req.body, req.user)));
export const submitResponseLabFeedback = controller.handle(async req => reviewTrial(await service.feedback(req.user.id, req.params.id, req.params.batchId, req.body)));
export const branchResponseLabTrial = controller.handle(req => service.branch(req.user.id, req.params.id, req.body));
