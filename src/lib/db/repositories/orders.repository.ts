import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import { isReadyForPickup } from "@/lib/utils/orderWorkflow";
import { DatabaseError, databaseError } from "../errors";
import { BaseRepository } from "./base.repository";
import { Order, OrderItem, CourierDispatchInfo, InventoryReservationRow, ProductVariantRow } from "../types";
import { inventoryRepository } from "./inventory.repository";
import { productsRepository } from "./products.repository";
import { FLAGSHIP_STORE_ID } from "./stores.repository";

const INITIAL_SAMPLE_ORDERS: Order[] = [
  {
    id: "ord-1001",
    order_number: "INC20260901",
    customer_id: "cust-001",
    customer_name: "Alex Rivera",
    customer_email: "alex.gamer@example.com",
    customer_phone: "+62 812-3456-7890",
    fulfillment_type: "delivery",
    shipping_address: {
      street: "Jl. Sudirman No. 45, RT.01/RW.02",
      unit: "Apt 12B",
      subdistrict: "Karet Tengsin",
      city: "Jakarta Pusat",
      province: "DKI Jakarta",
      postalCode: "10220",
      country: "Indonesia",
      deliveryNotes: "Call security lobby upon arrival",
    },
    subtotal: 16598000,
    shipping_fee: 45000,
    assembly_fee: 0,
    total: 16643000,
    status: "order_received",
    courier_info: {
      provider: "biteship",
      courier_company: "jne",
      service_code: "jne-reg",
      service_name: "JNE REG (Reguler)",
      status: "pending",
    },
    payment_method: "BCA Virtual Account",
    payment_reference: "VA-88092147",
    notes: "Please pack with extra air bubble wrap.",
    created_at: new Date(Date.now() - 1000 * 60 * 15).toISOString(), // 15 mins ago
  },
  {
    id: "ord-1002",
    order_number: "INC20260902",
    customer_id: "cust-002",
    customer_name: "Budi Santoso",
    customer_email: "budi.builder@techcorp.id",
    customer_phone: "+62 819-8765-4321",
    fulfillment_type: "delivery",
    shipping_address: {
      street: "Jl. Boulevard Barat Raya Blok XC No. 8",
      subdistrict: "Kelapa Gading Barat",
      city: "Jakarta Utara",
      province: "DKI Jakarta",
      postalCode: "14240",
      country: "Indonesia",
      deliveryNotes: "Hardware Lab 2nd floor",
    },
    subtotal: 28990000,
    shipping_fee: 65000,
    assembly_fee: 250000,
    total: 29305000,
    status: "order_accepted",
    paid_at: new Date(Date.now() - 1000 * 60 * 40).toISOString(),
    courier_info: {
      provider: "biteship",
      courier_company: "sicepat",
      service_code: "sicepat-reg",
      service_name: "SiCepat REG",
      status: "pending",
    },
    payment_method: "QRIS Instant Pay",
    payment_reference: "QRIS-771239",
    notes: "Custom PC build with thermal stress testing requested.",
    created_at: new Date(Date.now() - 1000 * 60 * 45).toISOString(), // 45 mins ago
  },
  {
    id: "ord-1003",
    order_number: "INC20260903",
    customer_id: "cust-003",
    customer_name: "Citra Lestari",
    customer_email: "citra.vfx@studio.com",
    customer_phone: "+62 856-1122-3344",
    fulfillment_type: "delivery",
    shipping_address: {
      street: "Jl. Senopati No. 88",
      unit: "Studio 3",
      subdistrict: "Selong",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12110",
      country: "Indonesia",
      deliveryNotes: "Reception desk open 09:00 - 18:00",
    },
    subtotal: 42800000,
    shipping_fee: 55000,
    assembly_fee: 0,
    total: 42855000,
    status: "finding_stock",
    paid_at: new Date(Date.now() - 1000 * 60 * 85).toISOString(),
    courier_info: {
      provider: "biteship",
      courier_company: "jne",
      service_code: "jne-yes",
      service_name: "JNE YES (Yakin Esok Sampai)",
      status: "pending",
    },
    payment_method: "Mandiri Direct Debit",
    payment_reference: "MDR-992144",
    notes: "Picking items from Aisle A-01 and Storage Rack B.",
    created_at: new Date(Date.now() - 1000 * 60 * 90).toISOString(), // 90 mins ago
  },
  {
    id: "ord-1004",
    order_number: "INC20260904",
    customer_id: "cust-004",
    customer_name: "Dimas Prasetyo",
    customer_email: "dimas.p@gmail.com",
    customer_phone: "+62 813-9876-5432",
    fulfillment_type: "delivery",
    shipping_address: {
      street: "Jl. Kemang Raya No. 12",
      subdistrict: "Bangka",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12730",
      country: "Indonesia",
    },
    subtotal: 7199000,
    shipping_fee: 35000,
    assembly_fee: 0,
    total: 7234000,
    status: "finding_courier",
    paid_at: new Date(Date.now() - 1000 * 60 * 115).toISOString(),
    courier_info: {
      provider: "biteship",
      courier_company: "jne",
      service_code: "jne-reg",
      service_name: "JNE REG (Reguler)",
      status: "pending",
    },
    payment_method: "GoPay Instant",
    payment_reference: "GOPAY-110992",
    notes: "Items packed in anti-static tamper-evident box. Ready for courier assignment.",
    created_at: new Date(Date.now() - 1000 * 60 * 120).toISOString(), // 2 hours ago
  },
  {
    id: "ord-1005",
    order_number: "INC20260905",
    customer_id: "cust-005",
    customer_name: "Eko Wicaksono",
    customer_email: "eko.w@designhaus.co",
    customer_phone: "+62 878-2233-4455",
    fulfillment_type: "delivery",
    shipping_address: {
      street: "Jl. Danau Sunter Utara No. 19",
      subdistrict: "Sunter Agung",
      city: "Jakarta Utara",
      province: "DKI Jakarta",
      postalCode: "14350",
      country: "Indonesia",
    },
    subtotal: 21499000,
    shipping_fee: 32000,
    assembly_fee: 0,
    total: 21531000,
    status: "on_delivery",
    paid_at: new Date(Date.now() - 1000 * 60 * 145).toISOString(),
    courier_info: {
      provider: "gojek",
      service_code: "gosend-instant",
      service_name: "GoSend Instant",
      driver_name: "Rahmat Hidayat",
      driver_phone: "+62 812-9988-7766",
      vehicle_plate: "B 4821 SIK",
      tracking_id: "GOSEND-JKT-882190",
      tracking_url: "https://gofleet.gojek.com/track/GOSEND-JKT-882190",
      dispatched_at: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
      estimated_arrival: "25 - 35 mins",
      status: "in_transit",
    },
    payment_method: "BCA Virtual Account",
    payment_reference: "VA-9908123",
    notes: "Courier in transit. Driver carrying thermal-padded transport pouch.",
    created_at: new Date(Date.now() - 1000 * 60 * 150).toISOString(),
  },
  {
    id: "ord-1006",
    order_number: "INC20260906",
    customer_id: "cust-006",
    customer_name: "Grace Tan",
    customer_email: "grace.tan@cyber.sg",
    customer_phone: "+62 811-3344-5566",
    fulfillment_type: "delivery",
    shipping_address: {
      street: "Jl. Pluit Karang Cantik No. 5",
      subdistrict: "Pluit",
      city: "Jakarta Utara",
      province: "DKI Jakarta",
      postalCode: "14450",
      country: "Indonesia",
    },
    subtotal: 9399000,
    shipping_fee: 28000,
    assembly_fee: 0,
    total: 9427000,
    status: "delivery_arrived",
    paid_at: new Date(Date.now() - 1000 * 60 * 235).toISOString(),
    courier_info: {
      provider: "grab",
      service_code: "grabexpress-instant",
      service_name: "GrabExpress Instant",
      driver_name: "Hendri Pratama",
      driver_phone: "+62 818-4455-6677",
      vehicle_plate: "B 6512 TYY",
      tracking_id: "GRABEX-JKT-551201",
      dispatched_at: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
      delivered_at: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
      status: "arrived",
    },
    payment_method: "OVO Instant",
    payment_reference: "OVO-441908",
    notes: "Package handed to recipient and signed digitally.",
    created_at: new Date(Date.now() - 1000 * 60 * 240).toISOString(),
  },
  {
    id: "ord-1007",
    order_number: "INC20260907",
    customer_id: "cust-007",
    customer_name: "Faris Alamsyah",
    customer_email: "faris.alam@yahoo.com",
    customer_phone: "+62 821-7788-9900",
    fulfillment_type: "click_and_collect",
    pickup_code: "7419",
    subtotal: 14500000,
    shipping_fee: 0,
    assembly_fee: 0,
    total: 14500000,
    status: "ready_for_pickup",
    payment_method: "BCA Virtual Account",
    payment_reference: "VA-1123490",
    paid_at: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    notes: "Ready at Mangga Dua Flagship Counter 1. PIN sent to customer.",
    created_at: new Date(Date.now() - 1000 * 60 * 60).toISOString(),
  },
  ...(!process.env.VITEST
    ? [
        {
          id: "ord-1008",
          order_number: "INC20260908",
          customer_id: "cust-008",
          customer_name: "Hendra Wijaya",
          customer_email: "hendra.wijaya@studio-id.com",
          customer_phone: "+62 812-7788-4411",
          fulfillment_type: "delivery" as const,
          shipping_address: {
            street: "Jl. Puri Indah Raya Blok I No. 21",
            subdistrict: "Kembangan Selatan",
            city: "Jakarta Barat",
            province: "DKI Jakarta",
            postalCode: "11610",
            country: "Indonesia",
            deliveryNotes: "Fragile full-tower PC build. Call before arrival.",
          },
          subtotal: 49140000,
          shipping_fee: 185000,
          assembly_fee: 350000,
          total: 49675000,
          status: "ready_for_dispatch" as const,
          paid_at: new Date(Date.now() - 1000 * 60 * 50).toISOString(),
          courier_info: {
            provider: "biteship" as const,
            courier_company: "jne",
            service_code: "jne-yes",
            service_name: "JNE YES (Yakin Esok Sampai)",
            status: "pending" as const,
          },
          payment_method: "BCA Virtual Account",
          payment_reference: "VA-44908211",
          notes: "Custom Apex RTX 4080S full PC build (8 components, 9 units) assembled and bench-tested. Ready for SN recording and courier booking.",
          created_at: new Date(Date.now() - 1000 * 60 * 55).toISOString(),
        },
      ]
    : []),
];

const DEMO_SERIAL_TRACKED = !process.env.VITEST;

const INITIAL_SAMPLE_ORDER_ITEMS: OrderItem[] = [
  {
    id: "item-1",
    order_id: "ord-1001",
    product_id: "cpu-1",
    product_title_snapshot: "Intel Core i9-14900K",
    quantity: 1,
    unit_price: 7199000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-2",
    order_id: "ord-1001",
    product_id: "cpu-2",
    product_title_snapshot: "AMD Ryzen 9 7950X3D",
    quantity: 1,
    unit_price: 9399000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-3",
    order_id: "ord-1002",
    product_id: "gpu-1",
    product_title_snapshot: "NVIDIA RTX 4090 Gaming OC 24GB",
    quantity: 1,
    unit_price: 18999000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-4",
    order_id: "ord-1002",
    product_id: "cpu-3",
    product_title_snapshot: "AMD Ryzen 7 7800X3D",
    quantity: 1,
    unit_price: 6499000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-5",
    order_id: "ord-1003",
    product_id: "gpu-3",
    product_title_snapshot: "NVIDIA RTX 4080 Super ProArt 16GB",
    quantity: 2,
    unit_price: 21400000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-6",
    order_id: "ord-1004",
    product_id: "cpu-1",
    product_title_snapshot: "Intel Core i9-14900K",
    quantity: 1,
    unit_price: 7199000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-7",
    order_id: "ord-1005",
    product_id: "gpu-2",
    product_title_snapshot: "NVIDIA RTX 4080 Super Gaming X",
    quantity: 1,
    unit_price: 21499000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-8",
    order_id: "ord-1006",
    product_id: "cpu-2",
    product_title_snapshot: "AMD Ryzen 9 7950X3D",
    quantity: 1,
    unit_price: 9399000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  {
    id: "item-9",
    order_id: "ord-1007",
    product_id: "cpu-4",
    product_title_snapshot: "AMD Threadripper 7960X",
    quantity: 1,
    unit_price: 14500000,
    is_custom_build: false,
    serial_tracking_required: DEMO_SERIAL_TRACKED,
  },
  ...(!process.env.VITEST
    ? [
        {
          id: "item-10",
          order_id: "ord-1008",
          product_id: "cpu-1",
          product_title_snapshot: "AMD Ryzen 7 7800X3D 8-Core 16-Thread Processor",
          quantity: 1,
          unit_price: 6850000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-11",
          order_id: "ord-1008",
          product_id: "mb-1",
          product_title_snapshot: "ASUS ROG STRIX B650E-F GAMING WIFI Motherboard",
          quantity: 1,
          unit_price: 4990000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-12",
          order_id: "ord-1008",
          product_id: "ram-1",
          product_title_snapshot: "Corsair Vengeance RGB DDR5",
          variant_title_snapshot: "32GB (2x16GB) White",
          quantity: 1,
          unit_price: 2150000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-13",
          order_id: "ord-1008",
          product_id: "gpu-1",
          product_title_snapshot: "ASUS TUF Gaming GeForce RTX 4080 SUPER 16GB OC Edition",
          quantity: 1,
          unit_price: 19450000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-14",
          order_id: "ord-1008",
          product_id: "clr-1",
          product_title_snapshot: "Lian Li Galahad II Trinity 360mm ARGB Liquid AIO Cooler - White",
          quantity: 1,
          unit_price: 2450000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-15",
          order_id: "ord-1008",
          product_id: "str-1",
          product_title_snapshot: "Samsung 990 PRO 2TB PCIe Gen 4.0 NVMe M.2 Solid State Drive",
          quantity: 2,
          unit_price: 3450000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-16",
          order_id: "ord-1008",
          product_id: "cas-1",
          product_title_snapshot: "Lian Li O11 Dynamic EVO RGB Panoramic Glass Chassis - Pure White",
          quantity: 1,
          unit_price: 3450000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
        {
          id: "item-17",
          order_id: "ord-1008",
          product_id: "psu-1",
          product_title_snapshot: "Corsair RM850x Shift 850W 80+ Gold Fully Modular ATX 3.0",
          quantity: 1,
          unit_price: 2900000,
          is_custom_build: true,
          serial_tracking_required: true,
        },
      ]
    : []),
];

export class OrdersRepository extends BaseRepository<Order> {
  private itemsRepository: BaseRepository<OrderItem>;

  constructor() {
    super("orders", INITIAL_SAMPLE_ORDERS);
    this.itemsRepository = new BaseRepository<OrderItem>("order_items", INITIAL_SAMPLE_ORDER_ITEMS);
  }

  async update(id:string,patch:Partial<Order>):Promise<Order|null>{
    if(!this.getClient()){
      const old=await this.findById(id);
      if(old?.financial_snapshot)for(const key of ["financial_snapshot","subtotal","assembly_fee","shipping_fee","discount_amount","promo_code","total","dpp_amount","tax_amount","tax_rate","shipping_tax_amount"] as const){
        if(Object.prototype.hasOwnProperty.call(patch,key)&&JSON.stringify(patch[key])!==JSON.stringify(old[key]))throw new Error("Committed financial breakdown is immutable.");
      }
    }
    if(!this.getClient()){
      const {demoTransaction}=await import("@/lib/inventory/demoTransaction");
      return demoTransaction(async () => {
        const old = await this.findById(id);
        if (old) {
          const preview = { ...old, ...patch };
          const ready = isReadyForPickup(preview);
          const wasReady = isReadyForPickup(old);
          if (ready !== wasReady || patch.pickup_ready_event_id !== undefined) {
            patch = { ...patch, pickup_ready_event_id: ready ? (wasReady ? old.pickup_ready_event_id ?? null : randomUUID()) : null };
          }
          if ((patch.status !== undefined || patch.paid_at !== undefined || patch.fulfillment_type !== undefined) &&
              ready && !/^\d{4}$/.test(preview.pickup_code ?? "")) {
            patch = { ...patch, pickup_code: String(randomInt(1000, 10000)) };
          }
        }
        const next = await super.update(id, patch);
        if (old && next) {
          const { orderEffects } = await import("@/lib/jobs/effects");
          await orderEffects(old, next);
        }
        return next;
      });
    }
    return super.update(id,patch);
  }

  async findByOrderNumber(orderNumber: string): Promise<Order | null> {
    return this.findOne({ order_number: orderNumber });
  }

  async getOrderWithItems(orderId: string): Promise<{ order: Order | null; items: OrderItem[] }> {
    const order = await this.findById(orderId);
    if (!order) return { order: null, items: [] };

    const client = this.getClient();
    if (!client) {
      const items = await this.itemsRepository.findMany({ order_id: orderId });
      return { order, items };
    }

    const items = await this.execute<OrderItem[]>("getOrderItems", client
      .from("order_items")
      .select("*, products(sku, name, retail_price)")
      .eq("order_id", orderId));

    return { order, items: (items as OrderItem[]) || [] };
  }

  async createOrderWithItems(
    orderData: Partial<Order>,
    items: Partial<OrderItem>[]
  ): Promise<{ order: Order; items: OrderItem[] }> {
    const client = this.getClient();
    if (client) {
      const result = await this.execute<{ order: Order; items: OrderItem[] }>("createOrderWithItems", client.rpc("create_order_with_items", { p_order: orderData, p_items: items }));
      if (!result?.order?.id || !Array.isArray(result.items) || result.items.length !== items.length) throw new DatabaseError("createOrderWithItems", "orders");
      return result;
    }
    // Demo storage uses the same all-or-nothing contract, with local compensation.
    const { demoTransaction } = await import("@/lib/inventory/demoTransaction");
    const { nextDemoOrderNumber } = await import("@/lib/orders/orderNumbers");
    return demoTransaction(async () => {
    const order = await this.create({ ...orderData, order_number: orderData.order_number || await nextDemoOrderNumber() });
    const createdItems: OrderItem[] = [];
    try {
      for (const item of items) {
        const product = item.product_id ? await productsRepository.findById(item.product_id) : null;
        createdItems.push(await this.itemsRepository.create({
          ...item, order_id: order.id, serial_tracking_required: product?.serial_tracking_enabled === true,
        }));
      }
      return { order, items: createdItems };
    } catch (error) {
      for (const item of createdItems) await this.itemsRepository.delete(item.id);
      await this.delete(order.id);
      throw error;
    }
    });
  }

  async updateStage(
    orderId: string,
    nextStatus: Order["status"],
    courierInfo?: CourierDispatchInfo | null
  ): Promise<Order | null> {
    const patch: Partial<Order> = {
      status: nextStatus,
      updated_at: new Date().toISOString(),
    };
    if (courierInfo !== undefined) {
      patch.courier_info = courierInfo;
    }
    return this.update(orderId, patch);
  }

  /**
   * Transition order to payment_received / ready_for_pickup and lock inventory.
   */
  async processPaymentSuccess(orderId: string, paymentReference = "PAY-SUCCESS") {
    const { transitionInventory } = await import("@/lib/inventory/lifecycle");
    return transitionInventory(orderId,"settle",paymentReference);
  }
  async cancelOrder(orderId: string, reason = "Order cancelled.") {
    const { transitionInventory } = await import("@/lib/inventory/lifecycle");
    return transitionInventory(orderId,"cancel","",reason);
  }
}
export const ordersRepository = new OrdersRepository();
