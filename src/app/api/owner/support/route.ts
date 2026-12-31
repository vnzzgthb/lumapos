import { support } from "@/lib/platform/support";

export const GET = (request: Request) => support(request, false);
export const POST = GET;
