import { pageGraph } from '../src/page-art.js';

try {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { client_id, artStyle, scenes, references } = JSON.parse(input);
  if (typeof client_id !== 'string' || !client_id.trim()) throw new Error('client_id is required');
  process.stdout.write(JSON.stringify({ client_id, prompt: pageGraph({ artStyle, scenes, references }) }) + '\n');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
