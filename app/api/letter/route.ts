import { postLetter, postOffice } from '@/lib/post';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(postOffice(process.env));
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  let same = false;
  try {
    same = origin !== null && new URL(origin).host === host;
  } catch {}
  if (!same) return Response.json({ ok: false, error: 'Letters can only be sent from the daktilo itself.' }, { status: 403 });

  const body = await request.text();
  if (body.length > 200_000) return Response.json({ ok: false, error: 'The page is too long to email.' }, { status: 413 });
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return Response.json({ ok: false, error: 'That letter could not be read.' }, { status: 400 });
  }
  const who = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  const result = await postLetter(input, who, process.env);
  return Response.json(result.body, { status: result.status });
}
