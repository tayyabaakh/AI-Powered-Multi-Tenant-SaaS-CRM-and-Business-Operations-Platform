export interface PageRequest {
  page: number;
  pageSize: number;
}

export interface Pagination extends PageRequest {
  total: number;
  totalPages: number;
}

export const toPagination = ({ page, pageSize }: PageRequest, total: number): Pagination => ({
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});
