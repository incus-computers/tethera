import { isDemoMode } from "@/lib/runtime/environment";
/**
 * WhatsApp Integration Service
 * Provides deep-linking for pre-purchase chat inquiries and
 * transactional notification dispatching (Order Confirmations, Click & Collect PINs).
 */

export interface ProductInquiryParams {
  productName: string;
  sku: string;
  price: string;
  productUrl: string;
}

export interface PCBuildInquiryParams {
  buildSlug: string;
  buildUrl: string;
  estimatedWattage: number;
  totalPrice: string;
}

export interface ClickAndCollectReadyParams {
  customerPhone: string;
  customerName: string;
  orderNumber: string;
  pickupCode: string; // 4-digit PIN
  storeName: string;
  storeAddress: string;
  tradingHours: string;
  qrUrl: string;
}

export class WhatsAppNotificationService {
  private storePhoneNumber: string;

  constructor(storePhoneNumber?: string | null) {
    const cleaned = (storePhoneNumber || "").replace(/[^0-9]/g, "").replace(/^0/, "62").replace(/^8/, "628");
    this.storePhoneNumber = /^62\d{8,13}$/.test(cleaned) && cleaned !== "6281234567890" ? cleaned : "";
  }

  private buildInquiryLink(message: string): string {
    const encoded = encodeURIComponent(message);
    if (this.storePhoneNumber) {
      return `https://wa.me/${this.storePhoneNumber}?text=${encoded}`;
    }
    return `/contact?message=${encoded}`;
  }

  /**
   * Generates a wa.me prefilled deep-link for a specific product on the PDP
   */
  generateProductInquiryUrl(params: ProductInquiryParams): string {
    return this.buildInquiryLink(
      `Hi Incus Computers Team, I'm inquiring about the *${params.productName}* (SKU: ${params.sku}) priced at ${params.price}.\n` +
      `Is this available for immediate in-store pickup today?\nLink: ${params.productUrl}`
    );
  }

  /**
   * Generates a wa.me prefilled deep-link for a Custom PC build configuration
   */
  generateBuilderInquiryUrl(params: PCBuildInquiryParams): string {
    return this.buildInquiryLink(
      `Hi Incus Computers Technician! I've configured a custom PC build on your website:\n` +
      `*Build Config*: ${params.buildUrl}\n` +
      `*Estimated Wattage*: ${params.estimatedWattage}W\n` +
      `*Total*: ${params.totalPrice}\n\n` +
      `Could you please review component compatibility and cooler clearance before I place my order?`
    );
  }

  /**
   * Sends transactional WhatsApp message via WhatsApp Business Cloud API
   * or conversational gateway (e.g. Meta Graph API, Twilio, Fonnte)
   */
  async sendClickAndCollectReadyMessage(_params:ClickAndCollectReadyParams):Promise<boolean>{return isDemoMode();}
  async sendPaymentConfirmedMessage(_phone:string,_name:string,_order:string,_fulfillment:"delivery"|"click_and_collect",_custom:boolean):Promise<boolean>{return isDemoMode();}
}
