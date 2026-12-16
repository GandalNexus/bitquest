/**
 * Studio wrapper: reuses the admin page `NewCoursePage`. The
 * `CourseForm` form detects the current prefix via
 * `useContentBasePath()` and routes its redirects to `/studio/courses`.
 */
export { default } from "@/app/(admin)/admin/courses/new/page";
export { metadata } from "@/app/(admin)/admin/courses/new/page";
