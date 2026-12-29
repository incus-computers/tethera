import "server-only";
import { BaseRepository } from "./base.repository";
import { ReturnRequestRow, RefundRow } from "../types";
import { ordersRepository } from "./orders.repository";
import { RefundError } from "@/lib/refunds/contracts";

const DEMO_INITIAL_RETURN_REQUESTS: ReturnRequestRow[] = !process.env.VITEST
  ? [
      {
        id: "rma-demo-1002",
        rma_number: "RMA-2026-0902",
        order_id: "ord-1002",
        customer_id: "cust-002",
        customer_email: "budi.builder@techcorp.id",
        status: "approved",
        reason: "defective",
        customer_notes:
          "Claimed Items: 1x AMD Ryzen 7 7800X3D\nSerial: SN-7800X3D-260902-02\nCPU failing POST on memory channel B, requesting partial refund for the Ryzen 7 7800X3D only.",
        admin_notes: "Approved for direct partial refund after diagnostic confirmation.",
        photos: [],
        requested_at: new Date(Date.now() - 1000 * 60 * 30).toISOString(),
        handled_by: "admin-super",
      },
      {
        id: "rma-demo-1002-gpu",
        rma_number: "RMA-2026-0902-B",
        order_id: "ord-1002",
        customer_id: "cust-002",
        customer_email: "budi.builder@techcorp.id",
        status: "requested",
        reason: "damaged",
        customer_notes:
          "Claimed Items: 1x NVIDIA RTX 4090 Gaming OC 24GB\nSerial: SN-RTX4090-260902-01\nGPU shroud fan #2 rattles loudly above 60% RPM. Requesting unit exchange.",
        photos: [],
        requested_at: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
      },
      {
        id: "rma-demo-1003",
        rma_number: "RMA-2026-0903",
        order_id: "ord-1003",
        customer_id: "cust-003",
        customer_email: "citra.vfx@studio.com",
        status: "requested",
        reason: "defective",
        customer_notes:
          "Serial: SN-FAKE-999999\nOne of the two RTX 4080 Super ProArt cards has loud coil whine under render load.",
        photos: [],
        requested_at: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
      },
    ]
  : [];

export class RmaRepository {
  public returnRequests: BaseRepository<ReturnRequestRow>;
  public refunds: BaseRepository<RefundRow>;

  constructor() {
    this.returnRequests = new BaseRepository<ReturnRequestRow>("return_requests", DEMO_INITIAL_RETURN_REQUESTS);
    this.refunds = new BaseRepository<RefundRow>("refunds", []);
  }

  /**
   * Submits a customer Return Merchandise Authorization (RMA) request (ADMIN-02, CUST-05)
   */
  async createReturnRequest(params: {
    orderNumber: string;
    customerEmail: string;
    reason: string;
    customerNotes?: string | null;
    photos?: string[];
  }): Promise<ReturnRequestRow> {
    const order = await ordersRepository.findByOrderNumber(params.orderNumber.trim().toUpperCase());
    if (!order) {
      throw new RefundError(`Order '${params.orderNumber}' not found.`);
    }

    if (order.customer_email.trim().toLowerCase() !== params.customerEmail.trim().toLowerCase()) {
      throw new RefundError("Customer email address does not match order record.");
    }

    const { createReturn } = await import("@/lib/refunds/service");
    return createReturn(order.id,params.reason,params.customerNotes,params.photos);
  }

  /**
   * Retrieves RMA return requests with optional filtering
   */
  async getReturnRequests(filter: {
    orderId?: string;
    customerEmail?: string;
    status?: ReturnRequestRow["status"];
  } = {}): Promise<ReturnRequestRow[]> {
    const query: Record<string, any> = {};
    if (filter.orderId) query.order_id = filter.orderId;
    if (filter.customerEmail) query.customer_email = filter.customerEmail;
    if (filter.status) query.status = filter.status;

    const results = await this.returnRequests.findMany(query);
    return results.sort(
      (a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime()
    );
  }

  /**
   * Updates RMA status by staff (e.g. approved, item received, inspected, rejected, completed)
   */
  async updateRmaStatus(
    rmaId: string,
    params: {
      status: ReturnRequestRow["status"];
      adminNotes?: string | null;
      handledBy?: string | null;
    }
  ): Promise<ReturnRequestRow | null> {
    const { transitionReturn } = await import("@/lib/refunds/service");
    return transitionReturn(rmaId,params.status,params.adminNotes,params.handledBy||"staff");
  }

  /**
   * Requests a verified financial refund; physical recovery uses inspected receipts.
   */
  async processRefund(params: {
    orderId: string;
    returnRequestId?: string | null;
    amount: number;
    requestKey: string;
    reason: string;
    restockInventory: boolean;
    processedBy: string;
  }): Promise<any> {
    const { issueRefund } = await import("@/lib/refunds/service");
    return issueRefund(params,params.processedBy);
  }

}

export const rmaRepository = new RmaRepository();
export const returnRequestsRepository = rmaRepository.returnRequests;
export const refundsRepository = rmaRepository.refunds;
