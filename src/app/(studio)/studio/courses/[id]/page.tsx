/**
 * Studio wrapper: reuses the admin page `EditCoursePage`. The
 * `CourseForm` and `ChapterForm` forms detect the prefix via
 * `useContentBasePath()` and route their redirects to `/studio`.
 *
 * Note: SSR `<Link href="/admin/..."/>` in the wrapper stay
 * admin-prefixed (Server Components cannot use the hook). An EDITOR
 * clicking the back-to-list button from Studio lands on
 * `/admin/courses`: the admin layout lets them through (EDITOR+ gate).
 */
export { default } from "@/app/(admin)/admin/courses/[id]/page";
export const dynamic = "force-dynamic";
