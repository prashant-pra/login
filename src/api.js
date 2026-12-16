export async function request(url, method = 'GET', body, signal) {
  const response = await fetch(url, {
    method, signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error || 'The request could not be completed.'), { status: response.status });
  return data;
}
