<template>
  <div class="flow" :class="{ 'viewport-pending': viewportPending }">
    <div v-if="shouldShowLoading || isBuildingView || viewportPending" class="loading-overlay">
      <vscode-progress-ring></vscode-progress-ring>
      <span class="ml-2 text-editor-fg">{{ loadingMessage }}</span>
    </div>
    
    <!-- Asset View -->
    <VueFlow
      v-if="shouldShowAssetView"
      :id="ASSET_FLOW_ID"
      v-model:elements="elements"
      :fit-view-on-init="false"
      class="basic-flow"
      :draggable="true"
      :node-draggable="true"
      @nodesDragged="onNodesDragged"
      @nodesInitialized="onAssetNodesInitialized"
      @moveStart="onViewportMoveStart"
      ref="flowRef"
    >
      <Background />
 
      <template #node-custom="nodeProps">
        <CustomNode
          :expanded-nodes="expandedNodes"
          @toggle-node-expand="toggleNodeExpand"
          :data="nodeProps.data"
          :node-props="nodeProps"
          :label="nodeProps.data.label"
          :expand-all-downstreams="expandAllDownstreams"
          :expand-all-upstreams="expandAllUpstreams"
          @addUpstream="onAddUpstream"
          @addDownstream="onAddDownstream"
          @node-click="onNodeClick"
          :selected-node-id="selectedNodeId"
          :show-expand-buttons="filterType === 'direct'"
        />
      </template>
      
      <!-- Filter Panel -->
      <FilterTab
        id="asset-filter-tab"
        :key="assetFilterTabKey"
        :filter-type="filterType"
        :expand-all-upstreams="expandAllUpstreams"
        :expand-all-downstreams="expandAllDownstreams"
        :show-pipeline-view="showPipelineView"
        :show-column-view="showColumnView"
        @update:filter-type="(value) => { filterType = value; if (value === 'direct') expandedNodes = {}; }"
        @update:expand-all-upstreams="expandAllUpstreams = $event"
        @update:expand-all-downstreams="expandAllDownstreams = $event"
        @pipeline-view="handlePipelineView"
        @column-view="handleColumnLevelLineage"
        @asset-view="(filterState) => { if (filterState) handleAssetView({ assetId: props.assetDataset?.id, assetDataset: props.assetDataset, pipelineData: props.pipelineData, LineageError: props.LineageError, filterState }); }"
        @reset="handleReset"
      />
      
      <Controls
        @zoom-in="onManualViewportChange"
        @zoom-out="onManualViewportChange"
        @fit-view="autoFitOnResize = true"
        :position="PanelPosition.BottomLeft"
        showZoom
        showFitView
        showInteractive
        class="custom-controls"
      />
    </VueFlow>

    <!-- Measure every pipeline node before enabling viewport culling. -->
    <VueFlow
      v-if="showPipelineView"
      :id="PIPELINE_FLOW_ID"
      :nodes="pipelineElements.nodes"
      :edges="pipelineElements.edges"
      :only-render-visible-elements="!viewportPending"
      @nodesInitialized="onPipelineNodesInitialized"
      @moveStart="onViewportMoveStart"
      :min-zoom="0.1"
      class="basic-flow"
      :draggable="true"
      :node-draggable="true"
    >
      <Background />

      <!-- Use the same FilterTab behavior/label as Asset view -->
      <FilterTab
        :filter-type="filterType"
        :expand-all-upstreams="expandAllUpstreams"
        :expand-all-downstreams="expandAllDownstreams"
        :show-pipeline-view="true"
        :show-column-view="false"
        @update:filter-type="(value) => { filterType = value; if (value === 'direct') expandedNodes = {}; }"
        @update:expand-all-upstreams="expandAllUpstreams = $event"
        @update:expand-all-downstreams="expandAllDownstreams = $event"
        @pipeline-view="handlePipelineView"
        @column-view="handleColumnLevelLineage"
        @asset-view="(filterState) => { if (filterState) handleAssetView({ assetId: props.assetDataset?.id, assetDataset: props.assetDataset, pipelineData: props.pipelineData, LineageError: props.LineageError, filterState }); }"
        @reset="handleReset"
      />

      <template #node-custom="nodeProps">
        <CustomNode
          :expanded-nodes="pipelineExpandedNodes"
          @toggle-node-expand="togglePipelineNodeExpand"
          :data="nodeProps.data"
          :label="nodeProps.data.label"
          :selected-node-id="pipelineSelectedNodeId"
          @node-click="onPipelineNodeClick"
          :show-expand-buttons="false"
        />
      </template>
      <MiniMap pannable zoomable class="minimap-bottom-right" />
      <Controls
        @zoom-in="onManualViewportChange"
        @zoom-out="onManualViewportChange"
        @fit-view="autoFitOnResize = true"
        :position="PanelPosition.BottomLeft"
        showZoom
        showFitView
        showInteractive
        class="custom-controls"
      />
    </VueFlow>

    <!-- Column Level View -->
    <VueFlow
      v-if="showColumnView"
      :id="COLUMN_FLOW_ID"
      :nodes="columnElements.nodes"
      :edges="columnElements.edges"
      @nodesInitialized="onColumnNodesInitialized"
      @moveStart="onViewportMoveStart"
      :min-zoom="0.1"
      class="basic-flow"
      :draggable="true"
      :node-draggable="true"
    >
      <Background />
      
      <!-- Error message on VueFlow background -->
      <div v-if="shouldShowError" class="error-on-flow">
        <div class="text-center text-editor-fg text-sm max-w-sm">{{ error }}</div>
      </div>
      <FilterTab
        :filterType="columnFilterType"
        :expandAllUpstreams="columnExpandAllUpstreams"
        :expandAllDownstreams="columnExpandAllDownstreams"
        :showPipelineView="false"
        :showColumnView="true"
        @update:filterType="(value) => { columnFilterType = value; }"
        @update:expandAllUpstreams="(value) => { columnExpandAllUpstreams = value; }"
        @update:expandAllDownstreams="(value) => { columnExpandAllDownstreams = value; }"
        @pipeline-view="handlePipelineView"
        @column-view="handleColumnLevelLineage"
        @asset-view="handleAssetViewWithFilter"
        @reset="handleReset"
      />
    
      <template #node-customWithColumn="nodeProps">
        <CustomNodeWithColumn
          :expanded-nodes="columnExpandedNodes"
          @toggle-node-expand="toggleColumnNodeExpand"
          :data="nodeProps.data"
          :selected-node-id="columnSelectedNodeId"
          @node-click="onColumnNodeClick"
          :show-expand-buttons="false"
          @column-hover="handleColumnHover"
          @column-leave="handleColumnLeave"
        />
      </template>
      
      <template #node-custom="nodeProps">
        <CustomNode
          :expanded-nodes="columnExpandedNodes"
          @toggle-node-expand="toggleColumnNodeExpand"
          :data="nodeProps.data"
          :selected-node-id="columnSelectedNodeId"
          @node-click="onColumnNodeClick"
          :show-expand-buttons="false"
          :label="nodeProps.data?.asset?.name || nodeProps.data?.label || ''"
        />
      </template>
      <MiniMap pannable zoomable class="minimap-bottom-right" />
      <Controls
        @zoom-in="onManualViewportChange"
        @zoom-out="onManualViewportChange"
        @fit-view="autoFitOnResize = true"
        :position="PanelPosition.BottomLeft"
        showZoom
        showFitView
        showInteractive
        class="custom-controls"
      />
    </VueFlow>
  </div>
</template>

<script setup lang="ts">
import {
  PanelPosition,
  VueFlow,
  useVueFlow,
  type NodeDragEvent,
  type XYPosition,
  type NodeMouseEvent,
  type Edge,
  type GraphNode
} from "@vue-flow/core";
import { Background } from "@vue-flow/background";
import { Controls } from "@vue-flow/controls";
import { MiniMap } from "@vue-flow/minimap";
import "@vue-flow/controls/dist/style.css";
import { computed, onMounted, onUnmounted, watch, ref, nextTick } from "vue";
import { layoutGraph } from "@/utilities/elkLayout";
import CustomNode from "@/components/lineage-flow/custom-nodes/CustomNodes.vue";
import CustomNodeWithColumn from "@/components/lineage-flow/custom-nodes/CustomNodesWithColumn.vue";
import FilterTab from "@/components/lineage-flow/filterTab/filterTab.vue";
import {
  generateGraphFromJSON,
  generateGraphForDownstream,
  generateGraphForUpstream,
  generateColumnGraph,
  generateColumnGraphForPipeline
} from "@/utilities/graphGenerator";
import { fetchAllDownstreams, fetchAllUpstreams } from "@/utilities/assetDependencies";
import { buildPipelineLineage, applyLayout as applyPipelineLayout } from "@/components/lineage-flow/pipeline-lineage/pipelineLineageBuilder";
import { buildColumnLineage } from "@/components/lineage-flow/column-level/useColumnLevel";
import { vscode } from "@/utilities/vscode";
import type { AssetDataset } from "@/types";

const props = defineProps<{
  assetDataset?: AssetDataset | null;
  pipelineData: any;
  isLoading: boolean;
  LineageError: string | null;
  // True when this data came from a -c parse, so missing columns are final.
  columnsParsed?: boolean;
}>();

// Shared UI state
const error = ref<string | null>(props.LineageError);
const showPipelineView = ref(false);
const showColumnView = ref(false);
const columnFetchPending = ref(false);
// True while a pipeline/column graph is being (re)built. Drives an immediate
// loading overlay for those slower builds, instead of a bare dark canvas.
const isBuildingView = ref(false);
// Nodes must mount for Vue Flow to measure them, but their initial viewport
// must not paint. Reveal each replacement graph only after its fit is applied.
const viewportPending = ref(false);
// Bumped whenever a (re)build starts; an async build only applies its result
// if it's still the latest, so a slow older build can't overwrite a newer one.
let buildGeneration = 0;
const showLoadingIndicator = ref(false);
let loadingTimer: NodeJS.Timeout | null = null;
const shouldAutoFit = ref(true);

const loadingMessage = computed(() =>
  showPipelineView.value
    ? "Building pipeline lineage…"
    : showColumnView.value
      ? "Building column lineage…"
      : "Loading lineage…"
);

// Debug computed properties
const shouldShowLoading = computed(() => {
  const isActuallyLoading = (props.isLoading || isLoadingLocal.value) || isLayouting.value || columnFetchPending.value;
  
  // Start timer when loading begins
  if (isActuallyLoading && !loadingTimer) {
    loadingTimer = setTimeout(() => {
      showLoadingIndicator.value = true;
    }, 300); // Show loading indicator after 300ms
  }
  
  // Clear timer and hide indicator when loading stops
  if (!isActuallyLoading) {
    if (loadingTimer) {
      clearTimeout(loadingTimer);
      loadingTimer = null;
    }
    showLoadingIndicator.value = false;
  }
  
  return isActuallyLoading && showLoadingIndicator.value;
});

const shouldShowError = computed(() => {
  return !!error.value;
});

const shouldShowAssetView = computed(() => {
  return !showPipelineView.value && !showColumnView.value;
});

// Each view gets its own Vue Flow instance id so their viewports don't leak
// into each other (e.g. the pipeline zoom carrying into the asset view).
const ASSET_FLOW_ID = "asset-lineage-flow";
const PIPELINE_FLOW_ID = "pipeline-lineage-flow";
const COLUMN_FLOW_ID = "column-lineage-flow";

// ===== Asset View State =====
const flowRef = ref(null);
const { nodes, edges, addNodes, addEdges, setNodes, setEdges, fitView, dimensions: assetDimensions, onNodeMouseEnter, onNodeMouseLeave, getNodes, getEdges } = useVueFlow(ASSET_FLOW_ID);
const { fitView: fitPipelineView, dimensions: pipelineDimensions, nodes: pipelineNodes } = useVueFlow(PIPELINE_FLOW_ID);
const { fitView: fitColumnView, dimensions: columnDimensions, nodes: columnNodes, getEdges: getColumnEdges, setEdges: setColumnEdges } = useVueFlow(COLUMN_FLOW_ID);
const elements = computed(() => [...nodes.value, ...edges.value]);
const selectedNodeId = ref<string | null>(null);
const isLoadingLocal = ref(true);
const isLayouting = ref(false);
const filterType = ref<"direct" | "all">("direct");
const expandAllDownstreams = ref(false);
const expandAllUpstreams = ref(false);
const expandedNodes = ref<{ [key: string]: boolean }>({});
// Track asset graph version to avoid reusing cached layout after interactive changes
const assetGraphVersion = ref(0);
// Key to reset asset FilterTab (collapse panel) when switching back
const assetFilterTabKey = ref(0);

// Debounce helper
function debounce<T extends (...args: any[]) => void>(fn: T, wait = 180) {
  let timerId: number | undefined;
  return (...args: Parameters<T>) => {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    timerId = window.setTimeout(() => fn(...args), wait);
  };
}

// Memoization for layouted graphs (asset view)
type LayoutedGraph = { nodes: any[]; edges: any[] };
const layoutCache = ref<Map<string, LayoutedGraph>>(new Map());
const clearLayoutCache = () => layoutCache.value.clear();
const computeCacheKey = (): string => {
  const assetId = props.assetDataset?.id ?? "";
  const upstreamIds = props.assetDataset?.upstreams?.map(u => u.name).sort() ?? [];
  const downstreamIds = props.assetDataset?.downstream?.map(d => d.name).sort() ?? [];
  
  return JSON.stringify({
    assetId,
    upstreamIds,
    downstreamIds,
    filterType: filterType.value,
    expandAllUpstreams: expandAllUpstreams.value,
    expandAllDownstreams: expandAllDownstreams.value,
    version: assetGraphVersion.value,
  });
};

const baseGraphData = computed(() => {
  if (!props.assetDataset) return { nodes: [], edges: [] };
  return generateGraphFromJSON(props.assetDataset, props.pipelineData);
});

const allDownstreamAssets = computed(() => {
  if (!props.assetDataset?.downstream || !expandAllDownstreams.value) return [];
  return props.assetDataset.downstream.reduce((acc: any[], downstream: any) => {
    return acc.concat(fetchAllDownstreams(downstream.name, props.pipelineData.assets));
  }, []);
});

const allUpstreamAssets = computed(() => {
  if (!props.assetDataset?.upstreams || !expandAllUpstreams.value) return [];
  return props.assetDataset.upstreams.reduce((acc: any[], upstream: any) => {
    return acc.concat(fetchAllUpstreams(upstream.name, props.pipelineData.assets));
  }, []);
});

const currentGraphData = computed(() => {
  if (filterType.value === "direct") {
    return baseGraphData.value;
  }
  if (filterType.value === "all") {
    let allNodes: any[] = [...baseGraphData.value.nodes];
    let allEdges: any[] = [...baseGraphData.value.edges];
    allDownstreamAssets.value.forEach((asset) => {
      const result = generateGraphForDownstream(asset.name, props.pipelineData);
      allNodes = [...allNodes, ...result.nodes];
      allEdges = [...allEdges, ...result.edges];
    });
    allUpstreamAssets.value.forEach((asset) => {
      const result = generateGraphForUpstream(
        asset.name,
        props.pipelineData,
        props.assetDataset?.id ?? ""
      );
      allNodes = [...allNodes, ...result.nodes];
      allEdges = [...allEdges, ...result.edges];
    });
    const nodeMap = new Map(allNodes.map(node => [node.id, node]));
    const edgeMap = new Map(allEdges.map(edge => [edge.id, edge]));
    return {
      nodes: Array.from(nodeMap.values()),
      edges: Array.from(edgeMap.values())
    };
  }
  return { nodes: [], edges: [] };
});

// Import utility functions to avoid duplication

const applyLayout = async (inputNodes?: any[], inputEdges?: any[]) => {
  const nodesToLayout = inputNodes || nodes.value;
  const edgesToLayout = inputEdges || edges.value;
  if (nodesToLayout.length === 0) return { nodes: [], edges: [] };
  const elkGraph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": "150",
      "elk.spacing.nodeNode": "0.0",
      // Preserve the centered placement of small asset neighborhoods. The
      // faster strategy matters for expanded graphs, but can skew short fans.
      "elk.layered.nodePlacement.strategy": nodesToLayout.length <= 100 ? "NETWORK_SIMPLEX" : "BRANDES_KOEPF",
      "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
      "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
      "elk.layered.considerModelOrder.strategy": "PREFER_NODES",
      "elk.layered.crossingMinimization.semiInteractive": "true",
      "elk.layered.unnecessaryBendpoints": "true",
    },
    children: nodesToLayout.map((node: any) => ({
      id: node.id,
      width: 150,
      height: 70,
      labels: [{ text: node.data.label }],
    })),
    edges: edgesToLayout.map((edge: any) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  };
  try {
    const layout = await layoutGraph(elkGraph as any);
    if (layout.children && layout.children.length) {
      const positions = new Map(layout.children.map((child) => [child.id, child]));
      const layoutedNodes = nodesToLayout.map((node: any) => {
        const layoutNode = positions.get(node.id);
        return layoutNode
          ? {
              ...node,
              position: {
                x: layoutNode.x ?? 0,
                y: layoutNode.y ?? 0,
              },
              zIndex: 1,
            }
          : node;
      });
      return { nodes: layoutedNodes, edges: edgesToLayout };
    }
  } catch (error) {
    console.error("Failed to apply ELK layout:", error);
  }
  return { nodes: nodesToLayout, edges: edgesToLayout };
};

const getUpstreamNodesAndEdges = (nodeId: string, allEdges: Edge[]) => {
  const upstreamNodes = new Set<string>([nodeId]);
  const upstreamEdges = new Set<Edge>();
  const queue = [nodeId];
  const visited = new Set<string>([nodeId]);
  while (queue.length > 0) {
    const currentNodeId = queue.shift()!;
    const incomingEdges = allEdges.filter((edge) => edge.target === currentNodeId);
    for (const edge of incomingEdges) {
      if (!visited.has(edge.source)) {
        visited.add(edge.source);
        upstreamNodes.add(edge.source);
        queue.push(edge.source);
      }
      upstreamEdges.add(edge);
    }
  }
  return { upstreamNodes, upstreamEdges };
};

const getDownstreamNodesAndEdges = (nodeId: string, allEdges: Edge[]) => {
  const downstreamNodes = new Set<string>([nodeId]);
  const downstreamEdges = new Set<Edge>();
  const queue = [nodeId];
  const visited = new Set<string>([nodeId]);
  while (queue.length > 0) {
    const currentNodeId = queue.shift()!;
    const outgoingEdges = allEdges.filter((edge) => edge.source === currentNodeId);
    for (const edge of outgoingEdges) {
      if (!visited.has(edge.target)) {
        visited.add(edge.target);
        downstreamNodes.add(edge.target);
        queue.push(edge.target);
      }
      downstreamEdges.add(edge);
    }
  }
  return { downstreamNodes, downstreamEdges };
};

const onNodeClick = (nodeId: string) => {
  selectedNodeId.value = selectedNodeId.value === nodeId ? null : nodeId;
};

const onNodesDragged = (draggedNodes: NodeDragEvent[]) => {
  setNodes(
    nodes.value.map((node) => {
      const draggedNode = draggedNodes.find((n) => n.node.id === node.id);
      return draggedNode ? { ...node, position: draggedNode.node.position as XYPosition } : node;
    })
  );
};


// A fit requested just after setNodes can see the previous graph's measured
// bounds. Coalesce fits and let ResizeObserver + Vue Flow finish measuring.
let fitRequest = 0;
const autoFitOnResize = ref(true);
const prepareViewportFit = () => {
  ++fitRequest;
  viewportPending.value = true;
  shouldAutoFit.value = true;
};
const activeView = computed(() => showColumnView.value ? "column" : showPipelineView.value ? "pipeline" : "asset");
watch(activeView, (view) => {
  // Refreshes for the column view must parse with -c, so tell the extension.
  vscode.postMessage({ command: "bruin.lineageViewChanged", payload: view });
  // Invalidate both the outgoing layout and any fit waiting for a frame.
  ++buildGeneration;
  prepareViewportFit();
  autoFitOnResize.value = true;
  columnFetchPending.value = false;
  isBuildingView.value = false;
  isLayouting.value = false;
}, { flush: "sync" });

const onManualViewportChange = () => {
  autoFitOnResize.value = false;
  ++fitRequest; // A pending automatic fit must not undo a user gesture.
};
const onViewportMoveStart = ({ event }: { event: unknown }) => {
  if (event) onManualViewportChange();
};

const fitViewSmooth = async (forceAutoFit = false, useAnimation = false) => {
  if (!forceAutoFit && !shouldAutoFit.value) {
    return;
  }
  const request = ++fitRequest;
  const generation = buildGeneration;
  const duration = useAnimation ? 300 : 0;
  const fit = showColumnView.value
    ? fitColumnView
    : showPipelineView.value
      ? fitPipelineView
      : fitView;

  await nextTick();
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  if (request !== fitRequest || generation !== buildGeneration) return;
  if (isBuildingView.value || columnFetchPending.value) return;
  const graphNodes = showColumnView.value ? columnNodes.value : showPipelineView.value ? pipelineNodes.value : nodes.value;
  // fitView silently omits unmeasured nodes, producing a partial fit followed
  // by another jump. nodesInitialized will retry once the whole graph is ready.
  if (!graphNodes.length || graphNodes.some(node => !node.hidden && (!node.dimensions.width || !node.dimensions.height))) return;

  const fitted = await fit({ padding: 0.2, duration });
  await nextTick();
  if (fitted && request === fitRequest && generation === buildGeneration) {
    shouldAutoFit.value = false;
    viewportPending.value = false;
  }
};

const activeDimensions = computed(() => showColumnView.value
  ? columnDimensions.value
  : showPipelineView.value ? pipelineDimensions.value : assetDimensions.value);

watch(
  () => [activeDimensions.value.width, activeDimensions.value.height],
  () => {
    if (autoFitOnResize.value) void fitViewSmooth(true, false);
  },
  { flush: "post" }
);

onUnmounted(() => { ++fitRequest; });

const _updateGraph = async () => {
  if (!showPipelineView.value && !showColumnView.value) {
    // Keep any existing graph on screen while the new one is laid out so an
    // asset switch swaps in place instead of flashing an empty canvas/spinner.
    // Only show the loading state (and clear) when there's nothing to show yet.
    const hasExistingGraph = nodes.value.length > 0;
    if (!hasExistingGraph) {
      isLoadingLocal.value = true;
      isLayouting.value = true;
      setNodes([]);
      setEdges([]);
    }

    const gen = ++buildGeneration;
    try {
      const graphData = currentGraphData.value;
      if (graphData.nodes.length > 0) {
        const key = computeCacheKey();
        let layoutedGraphData = layoutCache.value.get(key);
        if (!layoutedGraphData) {
          layoutedGraphData = await applyLayout(graphData.nodes, graphData.edges);
          layoutCache.value.set(key, layoutedGraphData);
        }
        // A newer build started while we were laying out; discard this result.
        if (gen !== buildGeneration) {
          return;
        }
        prepareViewportFit();
        setNodes(layoutedGraphData.nodes);
        setEdges(layoutedGraphData.edges);
        isLayouting.value = false;
        isLoadingLocal.value = false;
        await nextTick();

        await fitViewSmooth(true, false);
      } else {
        viewportPending.value = false;
        setNodes([]);
        setEdges([]);
        isLayouting.value = false;
        isLoadingLocal.value = false;
      }
    } catch (error) {
      console.error("Error updating graph:", error);
      if (gen === buildGeneration) {
        viewportPending.value = false;
        isLayouting.value = false;
        isLoadingLocal.value = false;
      }
    }
  }
};

const updateGraph = debounce(_updateGraph, 180);

let lastProcessedKey: string | null = null;

const processProperties = async () => {
  // Create a key based on current data to avoid duplicate processing
  const currentKey = JSON.stringify({
    assetId: props.assetDataset?.id,
    upstreamNames: props.assetDataset?.upstreams?.map(u => u.name).sort() ?? [],
    downstreamNames: props.assetDataset?.downstream?.map(d => d.name).sort() ?? [],
    pipelineAssets: props.pipelineData?.assets?.length,
    timestamp: Math.floor(Date.now() / 50) // Group calls within 50ms only
  });
  
  // Skip if we just processed the same data
  if (currentKey === lastProcessedKey) {
    console.log('⚡ [Lineage] Skipping duplicate processProperties call');
    return;
  }
  lastProcessedKey = currentKey;
  
  console.log('🔄 [Lineage] processProperties called');
  console.log('🔄 [Lineage] Has assetDataset:', !!props.assetDataset);
  console.log('🔄 [Lineage] Has pipelineData:', !!props.pipelineData);
  
  if (!props.assetDataset || !props.pipelineData) {
    isLoadingLocal.value = error.value === null;
    console.log('🔄 [Lineage] Missing data, isLoadingLocal set to:', isLoadingLocal.value);
    return;
  }
  
  // Don't set loading states here - let _updateGraph handle it
  error.value = null;
  // Keep the previous graph on screen through the debounce window; _updateGraph
  // swaps in the new layout in place (and only clears when there's nothing to
  // show yet), so switching assets no longer flashes an empty canvas.
  console.log('🔄 [Lineage] Starting graph update');
  try {
    await updateGraph();
    console.log('✅ [Lineage] Graph updated successfully');
  } catch (err) {
    console.error("Error processing properties:", err);
    error.value = "Failed to generate lineage graph. Please try again.";
    isLoadingLocal.value = false;
    isLayouting.value = false;
  }
};

const toggleNodeExpand = (nodeId: string) => {
  expandedNodes.value[nodeId] = !expandedNodes.value[nodeId];
};

const onAddUpstream = async (nodeId: string) => {
  isLayouting.value = true;
  const { nodes: newNodes, edges: newEdges } = generateGraphForUpstream(
    nodeId,
    props.pipelineData,
    props.assetDataset?.id ?? ""
  );
  const existingNodeIds = new Set(nodes.value.map(n => n.id));
  const filteredNodes = newNodes.filter(node => !existingNodeIds.has(node.id));
  const filteredEdges = newEdges.filter(edge => {
    const existingEdgeIds = new Set(edges.value.map(e => e.id));
    return !existingEdgeIds.has(edge.id);
  });
  if (filteredNodes.length > 0) {
    addNodes(filteredNodes);
  }
  if (filteredEdges.length > 0) {
    addEdges(filteredEdges);
  }
  expandedNodes.value[`${nodeId}_upstream`] = true;
  const layoutedData = await applyLayout();
  setNodes(layoutedData.nodes);
  setEdges(layoutedData.edges);
  await nextTick();
  isLayouting.value = false;
  // Force an (animated) fit so the viewport zooms out to reveal the newly
  // expanded upstream nodes — otherwise they're added off-screen.
  await fitViewSmooth(true, true);
  // Bump version so the next full recompute reflows with correct left/right ordering
  assetGraphVersion.value++;
};

const onAddDownstream = async (nodeId: string) => {
  isLayouting.value = true;
  const { nodes: newNodes, edges: newEdges } = generateGraphForDownstream(
    nodeId,
    props.pipelineData
  );
  const existingNodeIds = new Set(nodes.value.map(n => n.id));
  const filteredNodes = newNodes.filter(node => !existingNodeIds.has(node.id));
  const filteredEdges = newEdges.filter(edge => {
    const existingEdgeIds = new Set(edges.value.map(e => e.id));
    return !existingEdgeIds.has(edge.id);
  });
  if (filteredNodes.length > 0) {
    addNodes(filteredNodes);
  }
  if (filteredEdges.length > 0) {
    addEdges(filteredEdges);
  }
  expandedNodes.value[`${nodeId}_downstream`] = true;
  const layoutedData = await applyLayout();
  setNodes(layoutedData.nodes);
  setEdges(layoutedData.edges);
  await nextTick();
  isLayouting.value = false;
  // Force an (animated) fit so the viewport zooms out to reveal the newly
  // expanded downstream nodes — otherwise they're added off-screen.
  await fitViewSmooth(true, true);
  assetGraphVersion.value++;
};

const resetFilterState = () => {
  filterType.value = "direct";
  expandAllUpstreams.value = false;
  expandAllDownstreams.value = false;
};

const handleReset = async () => {
  resetFilterState();
  expandedNodes.value = {};
  showPipelineView.value = false;
  showColumnView.value = false;
  await updateGraph();
};

const handleAssetView = async (emittedData: {
  assetId?: string;
  assetDataset?: AssetDataset | null;
  pipelineData: any;
  LineageError: string | null;
  filterState?: { filterType: "direct" | "all"; expandAllUpstreams: boolean; expandAllDownstreams: boolean };
}) => {
  showPipelineView.value = false;
  showColumnView.value = false;
  error.value = null; // Clear any column lineage errors when switching to asset view
  if (emittedData.filterState) {
    filterType.value = emittedData.filterState.filterType;
    expandAllUpstreams.value = emittedData.filterState.expandAllUpstreams;
    expandAllDownstreams.value = emittedData.filterState.expandAllDownstreams;
    if (emittedData.filterState.filterType === 'direct') {
      expandedNodes.value = {};
    }
  }
  
  // Force FilterTab remount in asset view to close the panel
  assetFilterTabKey.value++;
  
  // _updateGraph reveals the replacement once it has been measured and fitted.
  await _updateGraph();
};

const handlePipelineView = async () => {
  showPipelineView.value = true;
  showColumnView.value = false;
  error.value = null; // Clear any column lineage errors when switching to pipeline view
  await buildPipelineElements();
};

// Column lineage is only present when parsed with `-c` (fetched on demand).
const hasColumnLineageData = (pd: any): boolean => {
  if (!pd) {
    return false;
  }
  return Boolean(pd.column_lineage) ||
    (Array.isArray(pd.assets) && pd.assets.some((a: any) =>
      a.columns?.length > 0 && a.columns.some((c: any) =>
        Array.isArray(c.upstreams) && c.upstreams.length > 0
      )
    ));
};

const handleColumnLevelLineage = async () => {
  showColumnView.value = true;
  showPipelineView.value = false;
  // Reset column filter state when entering column view
  // Set to "all" so buttons are visible, but keep both toggles inactive
  columnFilterType.value = "all";
  columnExpandAllUpstreams.value = false;
  columnExpandAllDownstreams.value = false;

  if (!hasColumnLineageData(props.pipelineData)) {
    fetchColumnLineage();
    return;
  }
  await buildColumnElements();
};

// Column data not loaded yet: fetch it on demand (-c) and show a spinner.
// When it arrives, the pipelineData watcher rebuilds the column view.
const fetchColumnLineage = () => {
  error.value = null;
  columnElements.value = { nodes: [], edges: [] };
  columnFetchPending.value = true;
  vscode.postMessage({ command: "bruin.fetchColumnLineage" });
};

// Identity of the current lineage target; stays stable across the repeated data
// refreshes for the same asset/pipeline so we can tell a switch from a refresh.
const computeTargetKey = () => {
  const ds = props.assetDataset as any;
  if (!ds) return "";
  return ds.isPipelineView ? `pipeline:${ds.name ?? ""}` : `asset:${ds.id ?? ds.name ?? ""}`;
};
let lastViewKey = "";

// Default view for the current target: pipeline view for a pipeline, else asset.
const selectDefaultViewForTarget = () => {
  const isPipeline = Boolean((props.assetDataset as any)?.isPipelineView);
  showColumnView.value = false;
  showPipelineView.value = isPipeline;
  if (isPipeline) {
    buildPipelineElements();
  } else if (props.assetDataset && props.pipelineData) {
    processProperties();
  }
};

onMounted(() => {
  shouldAutoFit.value = true;
  lastViewKey = computeTargetKey();
  selectDefaultViewForTarget();
});

watch(
  () => [filterType.value, expandAllUpstreams.value, expandAllDownstreams.value],
  () => {
    if (props.assetDataset && props.pipelineData && !showPipelineView.value && !showColumnView.value) {
      prepareViewportFit();
      updateGraph();
    }
  },
  { immediate: false }
);

// Clear every view's graph. Used when the new target has no lineage (error or
// empty parse) so the previous asset's graph isn't left visible in place.
const clearAllGraphs = () => {
  ++buildGeneration;
  ++fitRequest;
  viewportPending.value = false;
  setNodes([]);
  setEdges([]);
  pipelineElements.value = { nodes: [], edges: [] };
  columnElements.value = { nodes: [], edges: [] };
};

watch(
  () => [props.assetDataset, props.pipelineData],
  () => {
    const key = computeTargetKey();
    if (!props.assetDataset) {
      // The replacement asset produced no lineage: drop the stale graph rather
      // than leaving the previous asset's nodes under the current file.
      clearAllGraphs();
      lastViewKey = "";
      return;
    }

    if (key !== lastViewKey) {
      // Switched target: reset to its default view.
      autoFitOnResize.value = true;
      lastViewKey = key;
      selectDefaultViewForTarget();
      return;
    }

    // Same target refreshed: rebuild the current view instead of snapping away.
    if (showColumnView.value) {
      // A re-parse after a file change has no columns; refetch them once
      // (the pending flag stops a loop when the pipeline has none).
      if (!columnFetchPending.value && !props.columnsParsed && !hasColumnLineageData(props.pipelineData)) {
        fetchColumnLineage();
      } else {
        buildColumnElements();
      }
    } else if (showPipelineView.value) {
      buildPipelineElements();
    } else {
      processProperties();
    }
  },
  { immediate: false }
);

// A parse error (e.g. an on-demand column fetch that failed) must clear any
// pending/building state so the spinner can't hang, and surface the error.
watch(
  () => props.LineageError,
  (newError) => {
    if (newError) {
      viewportPending.value = false;
      columnFetchPending.value = false;
      isBuildingView.value = false;
      error.value = newError;
    }
  }
);

onNodeMouseEnter((event: NodeMouseEvent) => {
  if (showPipelineView.value || showColumnView.value) return;
  const hoveredNode = event.node;
  const allNodes = getNodes.value;
  const allEdges = getEdges.value;
  const { upstreamNodes, upstreamEdges } = getUpstreamNodesAndEdges(hoveredNode.id, allEdges);
  const { downstreamNodes, downstreamEdges } = getDownstreamNodesAndEdges(hoveredNode.id, allEdges);
  const highlightNodes = new Set([...upstreamNodes, ...downstreamNodes]);
  const highlightEdges = new Set([...upstreamEdges, ...downstreamEdges]);
  allNodes.forEach((node) => {
    if (!highlightNodes.has(node.id)) {
      node.class = `${node.class || ''} faded`.trim();
    }
  });
  allEdges.forEach((edge) => {
    if (!highlightEdges.has(edge)) {
      edge.class = `${edge.class || ''} faded`.trim();
    }
  });
});

onNodeMouseLeave(() => {
  if (showPipelineView.value || showColumnView.value) return;
  getNodes.value.forEach((node) => {
    if (node.class && typeof node.class === 'string') {
      node.class = node.class.replace(/faded/g, '').trim();
    }
  });
  getEdges.value.forEach((edge) => {
    if (edge.class && typeof edge.class === 'string') {
      edge.class = edge.class.replace(/faded/g, '').trim();
    }
  });
});

// ===== Pipeline View State and Logic =====
const pipelineSelectedNodeId = ref<string | null>(null);
const pipelineExpandedNodes = ref<{ [key: string]: boolean }>({});
const pipelineFilterType = ref<"direct" | "all">("all");
const pipelineExpandAllUpstreams = ref(true);
const pipelineExpandAllDownstreams = ref(true);
const pipelineElements = ref<any>({ nodes: [], edges: [] });

const togglePipelineNodeExpand = (nodeId: string) => {
  pipelineExpandedNodes.value[nodeId] = !pipelineExpandedNodes.value[nodeId];
};

const onPipelineNodeClick = (nodeId: string) => {
  pipelineSelectedNodeId.value = pipelineSelectedNodeId.value === nodeId ? null : nodeId;
};

const buildPipelineElements = async () => {
  if (!props.pipelineData) {
    viewportPending.value = false;
    pipelineElements.value = { nodes: [], edges: [] };
    return;
  }
  // Clear the previous pipeline's graph and show loading so the stale graph
  // isn't left on screen while this (possibly slow) build runs.
  pipelineElements.value = { nodes: [], edges: [] };
  prepareViewportFit();
  isBuildingView.value = true;
  const gen = ++buildGeneration;
  try {
    const lineageData = buildPipelineLineage(props.pipelineData);
    const { nodes: initialNodes, edges: initialEdges } = (await import("@/components/lineage-flow/pipeline-lineage/pipelineLineageBuilder")).generateGraph(
      lineageData,
      props.assetDataset?.name || ""
    );
    const { nodes: layoutNodes, edges: layoutEdges } = await applyPipelineLayout(initialNodes, initialEdges);
    // A newer build started while we were laying out; discard this stale result.
    if (gen !== buildGeneration) {
      return;
    }
    pipelineElements.value = { nodes: layoutNodes, edges: layoutEdges };
    if (!layoutNodes.length) viewportPending.value = false;
  } catch (err) {
    if (gen === buildGeneration) {
      viewportPending.value = false;
      error.value = "Failed to generate pipeline lineage.";
    }
    console.error("Error building pipeline lineage:", err);
  } finally {
    if (gen === buildGeneration) {
      isBuildingView.value = false;
      // Layout is ready; viewportPending still covers measurement and fitting.
      // Clear the initial asset-loading flag for a pipeline opened cold.
      isLoadingLocal.value = false;
    }
  }
};

const onPipelineNodesInitialized = async () => {
  if (activeView.value === "pipeline" && shouldAutoFit.value) await fitViewSmooth();
};

const handleAssetViewWithFilter = (filterState?: { filterType: "direct" | "all"; expandAllUpstreams: boolean; expandAllDownstreams: boolean }) => {
  handleAssetView({
    assetId: props.assetDataset?.id,
    assetDataset: props.assetDataset,
    pipelineData: props.pipelineData,
    LineageError: props.LineageError,
    filterState
  });
};

// ===== Column View State and Logic =====
const columnSelectedNodeId = ref<string | null>(null);
const columnExpandedNodes = ref<{ [key: string]: boolean }>({});
const columnFilterType = ref<"direct" | "all">("all");
const columnExpandAllUpstreams = ref(false);
const columnExpandAllDownstreams = ref(false);
const columnElements = ref<{ nodes: any[]; edges: any[] }>({ nodes: [], edges: [] });
const hoveredColumn = ref<{ assetName: string; columnName: string } | null>(null);

const originalColumnNodePositions = ref<{ [key: string]: { x: number; y: number } }>({});

const toggleColumnNodeExpand = (nodeId: string, type?: string) => {
  const currentNodes = columnElements.value.nodes;
  const expandedNode = currentNodes.find(node => node.id === nodeId);

  // Prevent focus assets from being collapsed
  if (expandedNode?.data?.asset?.isFocusAsset) {
    return;
  }

  columnExpandedNodes.value[nodeId] = !columnExpandedNodes.value[nodeId];

  // Only perform spacing algorithm when columns are toggled
  if (type === "columns") {
    recalculateColumnPositions();
  }
};

const recalculateColumnPositions = (): void => {
  const currentNodes = columnElements.value.nodes;

  // Reset all nodes to their original positions
  const nodesWithOriginalPositions = currentNodes.map(node => {
    const originalPosition = originalColumnNodePositions.value[node.id];
    if (originalPosition) {
      return {
        ...node,
        position: { x: originalPosition.x, y: originalPosition.y }
      };
    }
    return node;
  });

  // Identify focus asset and categorize nodes
  const focusNode = nodesWithOriginalPositions.find(node => node.data?.asset?.isFocusAsset);
  if (!focusNode) {
    applyColumnCumulativeSpacing(nodesWithOriginalPositions);
    return;
  }

  const upstreamNodes: GraphNode[] = [];
  const downstreamNodes: GraphNode[] = [];
  const focusNodes: GraphNode[] = [];

  nodesWithOriginalPositions.forEach(node => {
    if (node.data?.asset?.isFocusAsset) {
      focusNodes.push(node);
    } else if (node.position.x < focusNode.position.x) {
      upstreamNodes.push(node);
    } else {
      downstreamNodes.push(node);
    }
  });

  // Apply spacing independently for upstream and downstream nodes
  const spacedUpstreamNodes = applyColumnDirectionalSpacing(upstreamNodes, 'upstream');
  const spacedDownstreamNodes = applyColumnDirectionalSpacing(downstreamNodes, 'downstream');

  // Combine all nodes with their new positions
  const finalNodes = [
    ...spacedUpstreamNodes,
    ...focusNodes, // Focus nodes keep their original positions
    ...spacedDownstreamNodes
  ];

  columnElements.value = {
    nodes: finalNodes,
    edges: columnElements.value.edges
  };
};

const applyColumnDirectionalSpacing = (nodes: GraphNode[], direction: 'upstream' | 'downstream'): GraphNode[] => {
  if (nodes.length === 0) return [];

  // Sort nodes by Y position to apply spacing from top to bottom
  const sortedNodes = [...nodes].sort((a, b) => a.position.y - b.position.y);

  let cumulativeOffset = 0;
  return sortedNodes.map(node => {
    const isExpanded = columnExpandedNodes.value[node.id];
    const hasColumns = node.data?.columns?.length > 0;
    const isFocusAsset = node.data?.asset?.isFocusAsset;

    // Calculate the vertical space this node needs
    let nodeOffset = 0;
    if (isExpanded && hasColumns && !isFocusAsset) {
      const columnCount = node.data.columns.length;
      nodeOffset = columnCount * 18; // 18px per column
    }

    // Apply the cumulative offset to this node
    const newPosition = {
      x: node.position.x,
      y: node.position.y + cumulativeOffset
    };

    // Add this node's offset to the cumulative total
    cumulativeOffset += nodeOffset;

    return {
      ...node,
      position: newPosition
    };
  });
};

const applyColumnCumulativeSpacing = (nodes: GraphNode[]): void => {
  const sortedNodes = [...nodes].sort((a, b) => a.position.y - b.position.y);

  let cumulativeOffset = 0;
  const finalNodes = sortedNodes.map(node => {
    const isExpanded = columnExpandedNodes.value[node.id];
    const hasColumns = node.data?.columns?.length > 0;
    const isFocusAsset = node.data?.asset?.isFocusAsset;

    let nodeOffset = 0;
    if (isExpanded && hasColumns && !isFocusAsset) {
      const columnCount = node.data.columns.length;
      nodeOffset = columnCount * 18;
    }

    const newPosition = {
      x: node.position.x,
      y: node.position.y + cumulativeOffset
    };

    cumulativeOffset += nodeOffset;

    return {
      ...node,
      position: newPosition
    };
  });

  columnElements.value = {
    nodes: finalNodes,
    edges: columnElements.value.edges
  };
};

const onColumnNodeClick = (nodeId: string) => {
  columnSelectedNodeId.value = columnSelectedNodeId.value === nodeId ? null : nodeId;
};

const buildColumnElements = async () => {
  const newPipelineData = props.pipelineData;
  // We only reach here once data is available, so any pending on-demand fetch
  // has resolved — clear it so the spinner can't hang if columns are absent.
  columnFetchPending.value = false;
  if (!newPipelineData) {
    viewportPending.value = false;
    columnElements.value = { nodes: [], edges: [] };
    return;
  }
  if (!hasColumnLineageData(newPipelineData)) {
    viewportPending.value = false;
    columnElements.value = { nodes: [], edges: [] };
    error.value = "No column lineage data found. To view column-level lineage, ensure the pipeline data includes column information";
    return;
  }
  error.value = null;
  // Clear the previous graph and show loading so a stale column graph isn't
  // left on screen while this build runs.
  columnElements.value = { nodes: [], edges: [] };
  prepareViewportFit();
  isBuildingView.value = true;
  const gen = ++buildGeneration;
  try {
    const lineageData = buildColumnLineage(newPipelineData);
    // In pipeline view there is no single focus asset, so render column lineage
    // across every asset in the pipeline instead of centering on one.
    const isPipelineView = Boolean((props.assetDataset as any)?.isPipelineView);
    const { nodes: initialNodes, edges: initialEdges } = isPipelineView
      ? generateColumnGraphForPipeline(lineageData)
      : generateColumnGraph(lineageData, props.assetDataset?.name || "");
    const { nodes: layoutNodes, edges: layoutEdges } = await applyPipelineLayout(initialNodes, initialEdges);
    // A newer build started while we were laying out; discard this stale result.
    if (gen !== buildGeneration) {
      return;
    }

    // Save original positions for recalculation
    originalColumnNodePositions.value = {};
    layoutNodes.forEach(node => {
      originalColumnNodePositions.value[node.id] = {
        x: node.position.x,
        y: node.position.y
      };
    });

    columnElements.value = { nodes: layoutNodes, edges: layoutEdges };
    if (!layoutNodes.length) viewportPending.value = false;
  } catch (err) {
    if (gen === buildGeneration) {
      viewportPending.value = false;
      error.value = "Failed to generate column lineage.";
    }
    console.error("Error building column lineage:", err);
  } finally {
    if (gen === buildGeneration) {
      isBuildingView.value = false;
      // Keep viewportPending until fitting finishes, but clear initial loading.
      isLoadingLocal.value = false;
    }
  }
};

const onColumnNodesInitialized = async () => {
  if (activeView.value === "column" && shouldAutoFit.value) await fitViewSmooth();
};

const onAssetNodesInitialized = async () => {
  if (activeView.value === "asset" && shouldAutoFit.value) await fitViewSmooth();
};

// Walk the column-lineage edges connected to a column, upstream and downstream.
const findConnectedColumnEdges = (
  assetName: string,
  columnName: string,
  allEdges: any[],
  visited = new Set<string>()
): any[] => {
  const key = `${assetName.toLowerCase()}.${columnName.toLowerCase()}`;
  if (visited.has(key)) return [];
  visited.add(key);

  const matches = (a?: string, c?: string) =>
    a?.toLowerCase() === assetName.toLowerCase() && c?.toLowerCase() === columnName.toLowerCase();

  const directEdges = allEdges.filter(
    (edge) =>
      edge.data?.type === "column-lineage" &&
      (matches(edge.data.sourceAsset, edge.data.sourceColumn) ||
        matches(edge.data.targetAsset, edge.data.targetColumn))
  );

  const connected = [...directEdges];
  directEdges.forEach((edge) => {
    if (matches(edge.data.sourceAsset, edge.data.sourceColumn)) {
      connected.push(...findConnectedColumnEdges(edge.data.targetAsset, edge.data.targetColumn, allEdges, visited));
    }
    if (matches(edge.data.targetAsset, edge.data.targetColumn)) {
      connected.push(...findConnectedColumnEdges(edge.data.sourceAsset, edge.data.sourceColumn, allEdges, visited));
    }
  });

  return connected.filter((edge, i, self) => i === self.findIndex((e) => e.id === edge.id));
};

const styleColumnEdges = (connectedIds: Set<string> | null): void => {
  const dim = connectedIds !== null && connectedIds.size > 0;
  setColumnEdges(
    getColumnEdges.value.map((edge) => {
      const isConnected = connectedIds?.has(edge.id) ?? false;
      const style = typeof edge.style === "object" ? edge.style : {};
      return {
        ...edge,
        style: {
          ...style,
          stroke: isConnected ? "#3B82F6" : "#6b7280",
          strokeWidth: isConnected ? 1.5 : 0.3,
          opacity: !dim || isConnected ? 1 : 0.2,
          transition: "stroke 0.2s ease, stroke-width 0.2s ease, opacity 0.2s ease",
        },
      };
    })
  );
};

const handleColumnHover = (assetName: string, columnName: string): void => {
  hoveredColumn.value = { assetName, columnName };
  const connectedIds = new Set(
    findConnectedColumnEdges(assetName, columnName, getColumnEdges.value).map((e) => e.id)
  );
  styleColumnEdges(connectedIds);
};

const handleColumnLeave = (): void => {
  hoveredColumn.value = null;
  styleColumnEdges(null);
};
</script>

<style>
@import "@vue-flow/core/dist/style.css";
@import "@vue-flow/core/dist/theme-default.css";

.vue-flow__node.faded,
.vue-flow__edge.faded {
  opacity: 0.3;
  transition: opacity 0.2s ease-in-out;
}

.flow {
  @apply relative flex h-screen w-full p-0 !important;
}

/* Keep layout/measurement running without exposing the pre-fit frame. */
.viewport-pending .vue-flow__transformationpane,
.viewport-pending .vue-flow__minimap {
  opacity: 0;
  pointer-events: none;
}

.vue-flow__controls {
  bottom: 1rem !important;
  left: 1rem !important;
  top: auto !important;
  right: auto !important;
  background-color: transparent !important;
  display: flex !important;
  flex-direction: row !important;
  gap: 0.3rem;
}

.vue-flow__controls-button {
  @apply flex justify-center items-center p-0 border-solid border-notificationCenter-border bg-transparent rounded-md w-6 h-6 cursor-pointer hover:bg-editor-bg  !important;
}

.vue-flow__controls-button svg {
  @apply fill-current text-editor-fg !important;
}

.custom-controls .vue-flow__controls-button:hover {
  background-color: #444 !important;
}

.minimap-bottom-right {
  position: absolute !important;
  right: 0.75rem !important;
  bottom: 0.75rem !important;
  left: auto !important;
  top: auto !important;
  z-index: 10; /* above canvas */
  pointer-events: auto;
}

.error-message {
  flex-direction: column;
}

vscode-checkbox {
  @apply text-xs;
}

.loading-overlay {
  @apply absolute top-0 left-0 z-10 flex items-center justify-center w-full h-full bg-editor-bg;
}

.error-on-flow {
  @apply absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 flex items-center justify-center p-4 bg-editor-bg border border-gray-300 rounded-md shadow-lg pointer-events-none;
}
</style>
