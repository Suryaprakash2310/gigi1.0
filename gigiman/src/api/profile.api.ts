import apiClient from "./client";


export interface EmployeeProfile {
  _id: string;
  role: 'SINGLE_EMPLOYEE' | 'MULTIPLE_EMPLOYEE' | 'TOOL_SHOP';
  fullname?: string;
  empId?: string;
  storeName?: string;
  ownerName?: string;
  TeamId?: string;
  shopName?: string;
  phoneMasked?: string;
  phoneNo?: string;
  address?: any;
  storeLocation?: string;
  avatar?: string;
  verified?: string;
  services?: any[];
  capableservice?: any[];
  categories?: any[];
  unpaidCommission?: number;
  isBlockedByCommission?: boolean;
  commissionThreshold?: number;
}

export interface GetProfileResponse {
  success: boolean;
  employee: EmployeeProfile;
}

export interface Booking {
  _id: string;
  bookingCode?: string;
  bookingId?: string;
  createdAt: string;
  status: string;
  totalPrice?: number;
  isScheduled?: boolean;
  scheduleDateTime?: string;

  serviceCategoryName?: string;
  serviceName?: string;
  address?: string;
  advancePayment?: number;
  remainingAmount?: number;
  paymentStatus?: string;
  durationInMinutes?: number | string;
  employeeCount?: number | string;
  problemDescription?: string;
  items?: Array<{ name?: string; partName?: string; quantity?: number; qty?: number; price?: number }>;

  user?: {
    fullname?: string;
    phoneMasked?: string;
    phone?: string;
    phoneNumber?: string;
    address?: string;
  };

  primaryEmployee?: {
    empId?: string;
    fullname?: string;
  };

  servicerCompany?: {
    storeName?: string;
    TeamId?: string;
  };

  selectedToolshop?: {
    toolShopId?: string;
    storeLocation?: string;
  };
}

export interface BookingStats {
  todayJobs: number;
  todayEarnings: number;
  totalRevenue: number;
  totalDone: number;
}

export interface ChartDataPoint {
  _id: string | number;
  amount: number;
}

export interface BookingHistoryResponse {
  success: boolean;
  stats: BookingStats;
  charts: {
    weekly: ChartDataPoint[];
    monthly: ChartDataPoint[];
    yearly: ChartDataPoint[];
  };
  highestEarning: {
    weekly: ChartDataPoint;
    monthly: ChartDataPoint;
    yearly: ChartDataPoint;
  };
  totalBookings: number;
  bookings: Booking[];
}

export const ProfileAPI = {
  async getProfile(token: string, timeout?: number): Promise<EmployeeProfile> {
    const res = await apiClient.get<GetProfileResponse>(`/profile/getprofile?t=${Date.now()}`, {
      headers: { 
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
      },
      ...(timeout !== undefined && { timeout }),
    });
    return res.data.employee;
  },

  async editProfile(payload: Record<string, any>): Promise<EmployeeProfile> {
    const res = await apiClient.put<EmployeeProfile>(`/profile/edit-profile`, payload);
    return res.data;
  },
};

export const BookingAPI = {
  async getRecentBookings(): Promise<BookingHistoryResponse> {
    const res = await apiClient.get<BookingHistoryResponse>("/booking/history/servicer");
    return res.data;
  },
};
