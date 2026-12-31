import { support } from "@/lib/platform/support";

export const GET = (request: Request) => support(request, true);
export const POST = GET;
