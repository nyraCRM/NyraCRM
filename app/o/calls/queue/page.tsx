import { redirect } from "next/navigation";

/* /o/calls/queue was the native power-dial queue's own route while it sat in beta alongside the
   S9N iframe on /o/calls. That cutover is done — /o/calls now IS the native queue (with the same
   layout the iframe used to sit in), so this route is superseded. Redirect rather than delete
   outright, in case anything still links here (bookmarks, the admin console, muscle memory). */
export default function DialQueuePage() {
  redirect("/o/calls");
}
