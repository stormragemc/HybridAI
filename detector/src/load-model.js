import { checkModel } from './model.js';

export async function loadRefinedModel(baseUrl, refinementUrl) {
  async function read(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Cannot load model file: ' + response.status);
    return response.json();
  }
  const [base, refinement] = await Promise.all([read(baseUrl), read(refinementUrl)]);
  return checkModel({ ...base, refinement });
}
